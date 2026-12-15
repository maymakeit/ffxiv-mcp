/**
 * The upstream login (ADR 0001, 0003): XIVAuth is a Doorkeeper OAuth server. We are a confidential
 * client using authorization_code with PKCE (XIVAuth forces S256). Only verified Characters come back
 * from /api/v1/characters for the `character` and `character:all` scopes.
 */

export interface XivAuthTokens {
  accessToken: string;
  /** Only when the `refresh` scope was granted. */
  refreshToken?: string;
}

export interface XivAuthAccount {
  /** XIVAuth's user id: stable, used as our subject. */
  userId: string;
  /** Lodestone IDs of the Characters XIVAuth has verified for this user, in XIVAuth's order. */
  verifiedLodestoneIds: string[];
}

/** The seam the broker talks to; tests use a fake. */
export interface XivAuth {
  authorizeUrl(params: { state: string; codeChallenge: string }): URL;
  exchangeCode(code: string, codeVerifier: string): Promise<XivAuthTokens>;
  refresh(refreshToken: string): Promise<XivAuthTokens>;
  account(accessToken: string): Promise<XivAuthAccount>;
}

/** An HTTP error from XIVAuth; status 0 means it could not be reached. */
export class XivAuthError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export interface XivAuthOptions {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  userAgent: string;
}

interface CharacterJson {
  lodestone_id: string | number;
  verified?: boolean;
  verified_at?: string | null;
}

export function createXivAuth(opts: XivAuthOptions): XivAuth {
  const base = opts.baseUrl.replace(/\/$/, "");

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        headers: { "User-Agent": opts.userAgent, Accept: "application/json", ...(init.headers ?? {}) },
        signal: AbortSignal.timeout(15_000)
      });
    } catch (error) {
      throw new XivAuthError(0, `Could not reach XIVAuth: ${(error as Error).message}`);
    }
    if (!response.ok) {
      // Never log token bodies; the status is enough to debug.
      throw new XivAuthError(response.status, `XIVAuth ${init.method ?? "GET"} ${path} returned HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  }

  async function token(params: Record<string, string>): Promise<XivAuthTokens> {
    const body = new URLSearchParams({ ...params, client_id: opts.clientId, client_secret: opts.clientSecret });
    const json = await call<{ access_token: string; refresh_token?: string }>("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    return { accessToken: json.access_token, ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}) };
  }

  return {
    authorizeUrl({ state, codeChallenge }) {
      const url = new URL(`${base}/oauth/authorize`);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: opts.clientId,
        redirect_uri: opts.redirectUri,
        scope: opts.scopes,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256"
      }).toString();
      return url;
    },
    exchangeCode(code, codeVerifier) {
      return token({ grant_type: "authorization_code", code, code_verifier: codeVerifier, redirect_uri: opts.redirectUri });
    },
    refresh(refreshToken) {
      return token({ grant_type: "refresh_token", refresh_token: refreshToken });
    },
    async account(accessToken) {
      const headers = { Authorization: `Bearer ${accessToken}` };
      const [user, characters] = await Promise.all([
        call<{ id: string }>("/api/v1/user", { headers }),
        call<CharacterJson[]>("/api/v1/characters", { headers })
      ]);
      return { userId: String(user.id), verifiedLodestoneIds: verifiedIds(characters) };
    }
  };
}

/** Never trust an unverified Character: drop anything XIVAuth marks as not verified. */
export function verifiedIds(characters: CharacterJson[]): string[] {
  return characters
    .filter((c) => c.verified !== false && c.verified_at !== null)
    .map((c) => String(c.lodestone_id))
    .filter((id) => /^\d+$/.test(id));
}
