/** Runtime configuration, read once from environment variables. */

export type Language = "en" | "de" | "fr" | "ja";
export const LANGUAGES = ["en", "de", "fr", "ja"] as const;

export interface Config {
  transport: "stdio" | "http";
  host: string;
  port: number;
  /** Public URL of the MCP endpoint, e.g. https://ffxiv.maymakeit.dev/mcp */
  publicUrl: URL;
  allowedHosts: string[];
  /** "oidc": verify JWTs from an OIDC provider (Authelia in v1). "none": local use only. */
  authMode: "oidc" | "none";
  oidcIssuer: string;
  /** If set, tokens must have been issued to this client. */
  oidcClientId: string | undefined;
  /** The Owner's Characters by Lodestone ID; the first one is the Main. */
  ownerLodestoneIds: string[];
  defaultLanguage: Language;
  guestCallsPerMinute: number;
  userAgent: string;
  /** Git commit this build came from (Coolify's SOURCE_COMMIT), or null when unknown. */
  commit: string | null;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const transport = env.TRANSPORT === "http" ? "http" : "stdio";
  const port = Number(env.PORT ?? 8000);
  const publicUrl = new URL(env.PUBLIC_URL ?? `http://localhost:${port}/mcp`);
  const authMode = (env.AUTH_MODE ?? (transport === "http" ? "oidc" : "none")) as Config["authMode"];
  if (authMode !== "oidc" && authMode !== "none") throw new Error(`AUTH_MODE must be "oidc" or "none", got "${authMode}"`);

  // "::" listens on IPv4 and IPv6, so health checks against "localhost" (often ::1) work too.
  const host = env.HOST ?? (transport === "http" ? "::" : "127.0.0.1");
  const localOnly = ["127.0.0.1", "localhost", "::1"].includes(host);
  if (transport === "http" && authMode === "none" && !localOnly) {
    // ADR 0001: no anonymous access on anything reachable from outside.
    throw new Error("AUTH_MODE=none is only allowed when HOST is a localhost address.");
  }

  const ownerLodestoneIds = list(env.OWNER_LODESTONE_IDS);
  for (const id of ownerLodestoneIds) {
    if (!/^\d+$/.test(id)) throw new Error(`OWNER_LODESTONE_IDS must be numeric Lodestone IDs, got "${id}"`);
  }

  const lang = (env.DEFAULT_LANGUAGE ?? "en") as Language;
  if (!LANGUAGES.includes(lang)) throw new Error(`DEFAULT_LANGUAGE must be one of ${LANGUAGES.join(", ")}`);

  return {
    transport,
    host,
    port,
    publicUrl,
    allowedHosts: list(env.ALLOWED_HOSTS).length ? list(env.ALLOWED_HOSTS) : [publicUrl.hostname],
    authMode,
    oidcIssuer: (env.OIDC_ISSUER ?? "https://auth.maymakeit.dev").replace(/\/$/, ""),
    oidcClientId: env.OIDC_CLIENT_ID || undefined,
    ownerLodestoneIds,
    defaultLanguage: lang,
    guestCallsPerMinute: Number(env.GUEST_CALLS_PER_MINUTE ?? 20),
    userAgent: env.USER_AGENT ?? "ffxiv-mcp-server/0.1 (+https://github.com/maymakeit/ffxiv-mcp)",
    commit: env.SOURCE_COMMIT?.trim() || null
  };
}
