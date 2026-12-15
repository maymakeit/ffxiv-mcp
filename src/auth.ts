/**
 * v1 auth (ADR 0001): this server is an OAuth resource server. Clients get a token from the
 * OIDC provider (Authelia); we only verify it: RS256 signature via the provider's JWKS,
 * issuer, audience (this server's URL), expiry and, if configured, the client id.
 */
import type { OAuthMetadata, OAuthTokenVerifier } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Config } from "./config.js";

export async function loadAuthServerMetadata(config: Config): Promise<OAuthMetadata> {
  const url = `${config.oidcIssuer}/.well-known/oauth-authorization-server`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Could not load OAuth metadata from ${url}: HTTP ${response.status}`);
  return (await response.json()) as OAuthMetadata;
}

export function createVerifier(config: Config, metadata: OAuthMetadata): OAuthTokenVerifier {
  const jwksUri = (metadata as { jwks_uri?: string }).jwks_uri ?? `${config.oidcIssuer}/jwks.json`;
  const jwks = createRemoteJWKSet(new URL(jwksUri), { cacheMaxAge: 60 * 60 * 1000 });
  const resource = config.publicUrl.toString();

  return {
    async verifyAccessToken(token) {
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: metadata.issuer,
          audience: resource,
          requiredClaims: ["exp", "sub", "aud"]
        });
        const clientId = String(payload.client_id ?? payload.azp ?? "");
        if (config.oidcClientId && clientId !== config.oidcClientId) {
          throw new Error(`token was issued to client "${clientId}"`);
        }
        const scope = typeof payload.scope === "string" ? payload.scope : "";
        return {
          token,
          clientId,
          scopes: scope.split(" ").filter(Boolean),
          expiresAt: payload.exp,
          resource: new URL(resource),
          extra: { sub: payload.sub }
        };
      } catch (error) {
        console.error(`Rejected token: ${(error as Error).message}`);
        throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid or expired token");
      }
    }
  };
}
