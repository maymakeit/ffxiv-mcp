/**
 * This server as its own small OAuth authorization server (ADR 0003), brokering logins to XIVAuth.
 *
 *   MCP client --register/authorize--> us --authorize--> XIVAuth
 *   XIVAuth --code--> /oauth/xivauth/callback: we read the verified Characters, decide the tier
 *   us --code--> MCP client --token--> us: an access token carrying the Identity
 *
 * Nearly stateless, so a redeploy signs nobody out: client registrations and tokens are signed
 * (or, for refresh tokens, encrypted) with keys derived from AUTH_SECRET. Only logins in flight and
 * unused authorization codes live in memory, for ten minutes at most.
 */
import { createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthInfo, OAuthMetadata, OAuthTokenVerifier } from "@modelcontextprotocol/server";
import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import express, { type Request, type Response, type Router } from "express";
import { EncryptJWT, jwtDecrypt, jwtVerify, SignJWT } from "jose";
import { LRUCache } from "lru-cache";
import type { Config, XivAuthConfig } from "./config.js";
import { identityForAccount, type Identity } from "./identity.js";
import { XivAuthError, type XivAuth } from "./xivauth.js";

export const CALLBACK_PATH = "/oauth/xivauth/callback";
const ACCESS_TTL_S = 60 * 60;
const REFRESH_TTL_S = 30 * 24 * 60 * 60;
const LOGIN_TTL_MS = 10 * 60 * 1000;

interface Pending {
  clientId: string;
  redirectUri: string;
  clientState: string | undefined;
  codeChallenge: string;
  xivVerifier: string;
}

interface Grant {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  identity: Identity;
  xivRefreshToken: string | undefined;
}

export interface AuthServer {
  router: Router;
  verifier: OAuthTokenVerifier;
  metadata: OAuthMetadata;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function s256(verifier: string): string {
  return b64url(createHash("sha256").update(verifier).digest());
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function deriveKey(secret: string, purpose: string): Uint8Array {
  return new Uint8Array(hkdfSync("sha256", secret, "ffxiv-mcp", purpose, 32));
}

/** Allowed: https to an allowlisted host, or http to a loopback host (native clients). */
export function redirectAllowed(uri: string, hosts: string[]): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return false;
  return hosts.some((h) => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
}

export function createAuthServer(config: Config, xivauth: XivAuth): AuthServer {
  const xa: XivAuthConfig = config.xivauth!;
  const issuer = config.publicUrl.origin;
  const resource = config.publicUrl.toString();
  const signKey = deriveKey(xa.authSecret, "sign");
  const encKey = deriveKey(xa.authSecret, "encrypt");

  const pending = new LRUCache<string, Pending>({ max: 5_000, ttl: LOGIN_TTL_MS });
  const codes = new LRUCache<string, Grant>({ max: 5_000, ttl: LOGIN_TTL_MS });

  const metadata: OAuthMetadata = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    service_documentation: "https://github.com/maymakeit/ffxiv-mcp"
  } as OAuthMetadata;

  // --- client registrations: the client_id is a signed copy of what was registered ---

  async function signClient(redirectUris: string[], name: string | undefined): Promise<string> {
    return new SignJWT({ typ: "client", redirect_uris: redirectUris, ...(name ? { name } : {}) })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(issuer)
      .setIssuedAt()
      .sign(signKey);
  }

  async function readClient(clientId: string | undefined): Promise<{ redirectUris: string[] } | undefined> {
    if (!clientId) return undefined;
    try {
      const { payload } = await jwtVerify(clientId, signKey, { issuer, algorithms: ["HS256"] });
      if (payload.typ !== "client" || !Array.isArray(payload.redirect_uris)) return undefined;
      return { redirectUris: payload.redirect_uris.map(String) };
    } catch {
      return undefined;
    }
  }

  // --- tokens ---

  async function issueTokens(clientId: string, identity: Identity, xivRefreshToken: string | undefined) {
    const accessToken = await new SignJWT({ typ: "access", tier: identity.tier, lids: identity.lodestoneIds, client_id: clientId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(issuer)
      .setAudience(resource)
      .setSubject(identity.subject)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TTL_S}s`)
      .sign(signKey);
    const body: Record<string, unknown> = { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_TTL_S };
    // A refresh token only when XIVAuth gave us one, so a refresh can re-check the Characters there.
    if (xivRefreshToken) {
      body.refresh_token = await new EncryptJWT({ typ: "refresh", client_id: clientId, xrt: xivRefreshToken })
        .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
        .setIssuer(issuer)
        .setIssuedAt()
        .setExpirationTime(`${REFRESH_TTL_S}s`)
        .encrypt(encKey);
    }
    return body;
  }

  const verifier: OAuthTokenVerifier = {
    async verifyAccessToken(token): Promise<AuthInfo> {
      try {
        const { payload } = await jwtVerify(token, signKey, { issuer, audience: resource, algorithms: ["HS256"], requiredClaims: ["exp", "sub"] });
        if (payload.typ !== "access") throw new Error("not an access token");
        return {
          token,
          clientId: String(payload.client_id ?? ""),
          scopes: [],
          expiresAt: payload.exp,
          resource: new URL(resource),
          extra: { sub: payload.sub, tier: payload.tier, lodestoneIds: payload.lids }
        };
      } catch {
        throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid or expired token");
      }
    }
  };

  // --- endpoints ---

  const router = express.Router();
  const form = express.urlencoded({ extended: false, limit: "16kb" });
  const json = express.json({ limit: "16kb" });

  const noStore = (res: Response) => res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
  const oauthError = (res: Response, status: number, error: string, description: string) =>
    noStore(res).status(status).json({ error, error_description: description });
  const cors = (_req: Request, res: Response, next: () => void) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "POST, OPTIONS" });
    next();
  };
  router.options(["/register", "/token"], cors, (_req, res) => void res.status(204).end());

  router.post("/register", cors, json, async (req, res) => {
    const body = (req.body ?? {}) as { redirect_uris?: unknown; client_name?: unknown };
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
    if (!uris.length) return oauthError(res, 400, "invalid_redirect_uri", "redirect_uris is required.");
    const bad = uris.find((u) => !redirectAllowed(u, xa.redirectHosts));
    if (bad) return oauthError(res, 400, "invalid_redirect_uri", `Redirect URI not allowed: ${bad}`);
    const name = typeof body.client_name === "string" ? body.client_name.slice(0, 100) : undefined;
    const clientId = await signClient(uris, name);
    noStore(res).status(201).json({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: uris,
      ...(name ? { client_name: name } : {}),
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"]
    });
  });

  router.get("/authorize", async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const client = await readClient(q.client_id);
    // Until client and redirect are known good, never redirect: show the error here.
    if (!client) return void res.status(400).type("text").send("Unknown client. Remove and re-add the connector.");
    if (!q.redirect_uri || !client.redirectUris.includes(q.redirect_uri)) {
      return void res.status(400).type("text").send("This redirect URI was not registered for this client.");
    }
    const back = new URL(q.redirect_uri);
    const fail = (error: string, description: string) => {
      back.searchParams.set("error", error);
      back.searchParams.set("error_description", description);
      if (q.state) back.searchParams.set("state", q.state);
      back.searchParams.set("iss", issuer);
      res.redirect(back.toString());
    };
    if (q.response_type !== "code") return fail("unsupported_response_type", "Only response_type=code is supported.");
    if (!q.code_challenge || q.code_challenge_method !== "S256") return fail("invalid_request", "PKCE with S256 is required.");
    if (q.resource && q.resource.replace(/\/$/, "") !== resource.replace(/\/$/, "")) {
      return fail("invalid_target", `This server only issues tokens for ${resource}.`);
    }

    const state = b64url(randomBytes(24));
    const xivVerifier = b64url(randomBytes(32));
    pending.set(state, {
      clientId: q.client_id!,
      redirectUri: q.redirect_uri,
      clientState: q.state,
      codeChallenge: q.code_challenge,
      xivVerifier
    });
    res.redirect(xivauth.authorizeUrl({ state, codeChallenge: s256(xivVerifier) }).toString());
  });

  router.get(CALLBACK_PATH, async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const login = q.state ? pending.get(q.state) : undefined;
    if (!login) return void res.status(400).type("text").send("This login expired or was already used. Start again from Claude.");
    pending.delete(q.state!);

    const back = new URL(login.redirectUri);
    if (login.clientState) back.searchParams.set("state", login.clientState);
    back.searchParams.set("iss", issuer);
    const fail = (error: string, description: string) => {
      back.searchParams.set("error", error);
      back.searchParams.set("error_description", description);
      res.redirect(back.toString());
    };
    if (q.error || !q.code) return fail("access_denied", "XIVAuth login was cancelled or refused.");

    try {
      const tokens = await xivauth.exchangeCode(q.code, login.xivVerifier);
      const account = await xivauth.account(tokens.accessToken);
      const identity = identityForAccount(account.userId, account.verifiedLodestoneIds, config);
      const code = b64url(randomBytes(32));
      codes.set(code, {
        clientId: login.clientId,
        redirectUri: login.redirectUri,
        codeChallenge: login.codeChallenge,
        identity,
        xivRefreshToken: tokens.refreshToken
      });
      back.searchParams.set("code", code);
      res.redirect(back.toString());
    } catch (error) {
      console.error(`XIVAuth login failed: ${(error as Error).message}`);
      fail("server_error", "Could not complete the XIVAuth login. Try again.");
    }
  });

  router.post("/token", cors, form, async (req, res) => {
    const p = (req.body ?? {}) as Record<string, string | undefined>;
    if (p.grant_type === "authorization_code") {
      const grant = p.code ? codes.get(p.code) : undefined;
      if (grant) codes.delete(p.code!); // single use, even when the checks below fail
      if (!grant || grant.clientId !== p.client_id || grant.redirectUri !== p.redirect_uri) {
        return oauthError(res, 400, "invalid_grant", "Invalid, expired or already used authorization code.");
      }
      if (!p.code_verifier || !sameString(s256(p.code_verifier), grant.codeChallenge)) {
        return oauthError(res, 400, "invalid_grant", "PKCE verification failed.");
      }
      return void noStore(res).json(await issueTokens(grant.clientId, grant.identity, grant.xivRefreshToken));
    }

    if (p.grant_type === "refresh_token") {
      let xrt: string;
      let clientId: string;
      try {
        const { payload } = await jwtDecrypt(p.refresh_token ?? "", encKey, { issuer });
        if (payload.typ !== "refresh" || typeof payload.xrt !== "string") throw new Error("not a refresh token");
        clientId = String(payload.client_id);
        xrt = payload.xrt;
      } catch {
        return oauthError(res, 400, "invalid_grant", "Invalid or expired refresh token.");
      }
      if (p.client_id && p.client_id !== clientId) return oauthError(res, 400, "invalid_grant", "Refresh token was issued to another client.");
      try {
        // Re-check with XIVAuth: a revoked app or an unverified Main shows up here.
        const tokens = await xivauth.refresh(xrt);
        const account = await xivauth.account(tokens.accessToken);
        const identity = identityForAccount(account.userId, account.verifiedLodestoneIds, config);
        return void noStore(res).json(await issueTokens(clientId, identity, tokens.refreshToken));
      } catch (error) {
        console.error(`XIVAuth refresh failed: ${(error as Error).message}`);
        const refused = error instanceof XivAuthError && error.status >= 400 && error.status < 500;
        if (!refused) return oauthError(res, 503, "temporarily_unavailable", "XIVAuth is not answering. Try again later.");
        return oauthError(res, 400, "invalid_grant", "XIVAuth no longer accepts this login. Sign in again.");
      }
    }

    return oauthError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
  });

  return { router, verifier, metadata };
}
