import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express from "express";
import { loadConfig } from "../src/config.js";
import { identityForAccount, identityFrom } from "../src/identity.js";
import { CALLBACK_PATH, createAuthServer, redirectAllowed, s256 } from "../src/oauth.js";
import { resolveCharacter, type Deps } from "../src/tools/shared.js";
import { verifiedIds, XivAuthError, type XivAuth, type XivAuthAccount } from "../src/xivauth.js";

const OWNER_MAIN = "41311566";
const CLIENT_REDIRECT = "https://claude.ai/api/mcp/auth_callback";

/** A fake XIVAuth: whoever logs in next is `nextAccount`. */
class FakeXivAuth implements XivAuth {
  nextAccount: XivAuthAccount = { userId: "u1", verifiedLodestoneIds: [OWNER_MAIN] };
  refreshFails: number | undefined;
  lastChallenge = "";
  private readonly codes = new Map<string, { challenge: string; account: XivAuthAccount }>();
  private readonly tokens = new Map<string, XivAuthAccount>();

  authorizeUrl({ state, codeChallenge }: { state: string; codeChallenge: string }): URL {
    this.lastChallenge = codeChallenge;
    const url = new URL("https://xivauth.test/oauth/authorize");
    url.searchParams.set("state", state);
    return url;
  }
  /** What XIVAuth does after the user logs in: hand out a code bound to the PKCE challenge. */
  login(): string {
    const code = randomBytes(8).toString("hex");
    this.codes.set(code, { challenge: this.lastChallenge, account: this.nextAccount });
    return code;
  }
  async exchangeCode(code: string, verifier: string) {
    const c = this.codes.get(code);
    if (!c || s256(verifier) !== c.challenge) throw new XivAuthError(400, "bad code");
    this.codes.delete(code);
    return this.mint(c.account);
  }
  async refresh(refreshToken: string) {
    if (this.refreshFails) throw new XivAuthError(this.refreshFails, "refused");
    const account = this.tokens.get(refreshToken);
    if (!account) throw new XivAuthError(400, "bad refresh");
    return this.mint(this.nextAccount.userId === account.userId ? this.nextAccount : account);
  }
  async account(accessToken: string) {
    const a = this.tokens.get(accessToken);
    if (!a) throw new XivAuthError(401, "bad token");
    return a;
  }
  private mint(account: XivAuthAccount) {
    const accessToken = `at-${randomBytes(6).toString("hex")}`;
    const refreshToken = `rt-${randomBytes(6).toString("hex")}`;
    this.tokens.set(accessToken, account);
    this.tokens.set(refreshToken, account);
    return { accessToken, refreshToken };
  }
}

const config = loadConfig({
  TRANSPORT: "http",
  PUBLIC_URL: "https://ffxiv.example.dev/mcp",
  OWNER_LODESTONE_IDS: `${OWNER_MAIN},999`,
  XIVAUTH_CLIENT_ID: "id",
  XIVAUTH_CLIENT_SECRET: "secret",
  AUTH_SECRET: "x".repeat(40)
});
const fake = new FakeXivAuth();
const auth = createAuthServer(config, fake);
let base = "";
let server: ReturnType<express.Express["listen"]>;

before(async () => {
  const app = express();
  app.use(auth.router);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

async function register(redirectUris = [CLIENT_REDIRECT]): Promise<Response> {
  return fetch(`${base}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: redirectUris, client_name: "Claude" })
  });
}

function location(res: Response): URL {
  assert.equal(res.status, 302, `expected a redirect, got ${res.status}`);
  return new URL(res.headers.get("location")!);
}

function token(params: Record<string, string>): Promise<Response> {
  return fetch(`${base}/token`, { method: "POST", body: new URLSearchParams(params) });
}

/** The whole dance as an MCP client would do it; returns the token response. */
async function signIn(): Promise<{ clientId: string; body: Record<string, unknown> }> {
  const { client_id: clientId } = (await (await register()).json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(`${base}/authorize`);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLIENT_REDIRECT,
    code_challenge: s256(verifier),
    code_challenge_method: "S256",
    state: "client-state",
    resource: "https://ffxiv.example.dev/mcp"
  }).toString();
  const toXivAuth = location(await fetch(authorize, { redirect: "manual" }));
  assert.equal(toXivAuth.host, "xivauth.test");

  const callback = new URL(`${base}${CALLBACK_PATH}`);
  callback.searchParams.set("state", toXivAuth.searchParams.get("state")!);
  callback.searchParams.set("code", fake.login());
  const back = location(await fetch(callback, { redirect: "manual" }));
  assert.equal(`${back.origin}${back.pathname}`, CLIENT_REDIRECT);
  assert.equal(back.searchParams.get("state"), "client-state");

  const res = await token({ grant_type: "authorization_code", code: back.searchParams.get("code")!, client_id: clientId, redirect_uri: CLIENT_REDIRECT, code_verifier: verifier });
  assert.equal(res.status, 200);
  return { clientId, body: (await res.json()) as Record<string, unknown> };
}

test("metadata points at this server", () => {
  assert.equal(auth.metadata.issuer, "https://ffxiv.example.dev");
  assert.equal(auth.metadata.registration_endpoint, "https://ffxiv.example.dev/register");
  assert.deepEqual(auth.metadata.code_challenge_methods_supported, ["S256"]);
});

test("the Owner signs in through XIVAuth and gets the owner tier", async () => {
  fake.nextAccount = { userId: "u1", verifiedLodestoneIds: ["123", OWNER_MAIN] };
  const { body } = await signIn();
  const info = await auth.verifier.verifyAccessToken(String(body.access_token));
  assert.deepEqual(identityFrom(info, config), { subject: "xivauth:u1", tier: "owner", lodestoneIds: [OWNER_MAIN, "999"] });
  assert.ok(body.refresh_token);
});

test("anyone else is a Guest with their own verified Characters, Main first", async () => {
  fake.nextAccount = { userId: "u2", verifiedLodestoneIds: ["555", "666"] };
  const { body } = await signIn();
  const identity = identityFrom(await auth.verifier.verifyAccessToken(String(body.access_token)), config);
  assert.deepEqual(identity, { subject: "xivauth:u2", tier: "guest", lodestoneIds: ["555", "666"] });
});

test("a refresh re-checks XIVAuth, so losing the Main drops to Guest", async () => {
  fake.nextAccount = { userId: "u3", verifiedLodestoneIds: [OWNER_MAIN] };
  const { clientId, body } = await signIn();
  fake.nextAccount = { userId: "u3", verifiedLodestoneIds: [] };
  const res = await token({ grant_type: "refresh_token", refresh_token: String(body.refresh_token), client_id: clientId });
  assert.equal(res.status, 200);
  const next = (await res.json()) as { access_token: string };
  assert.equal(identityFrom(await auth.verifier.verifyAccessToken(next.access_token), config).tier, "guest");
});

test("refresh: XIVAuth refusing means sign in again, XIVAuth down means try later", async () => {
  fake.nextAccount = { userId: "u4", verifiedLodestoneIds: [] };
  const { body } = await signIn();
  fake.refreshFails = 401;
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: String(body.refresh_token) })).status, 400);
  fake.refreshFails = 502;
  assert.equal((await token({ grant_type: "refresh_token", refresh_token: String(body.refresh_token) })).status, 503);
  fake.refreshFails = undefined;
});

test("codes are single use and need the right PKCE verifier", async () => {
  const { client_id: clientId } = (await (await register()).json()) as { client_id: string };
  const authorize = new URL(`${base}/authorize`);
  authorize.search = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: CLIENT_REDIRECT, code_challenge: s256("right"), code_challenge_method: "S256" }).toString();
  const state = location(await fetch(authorize, { redirect: "manual" })).searchParams.get("state")!;
  const back = location(await fetch(`${base}${CALLBACK_PATH}?state=${state}&code=${fake.login()}`, { redirect: "manual" }));
  const code = back.searchParams.get("code")!;
  const wrong = await token({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: CLIENT_REDIRECT, code_verifier: "wrong" });
  assert.equal(wrong.status, 400);
  const replay = await token({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: CLIENT_REDIRECT, code_verifier: "right" });
  assert.equal(replay.status, 400, "a code that failed once is gone");
  // The login state is single use too.
  assert.equal((await fetch(`${base}${CALLBACK_PATH}?state=${state}&code=x`, { redirect: "manual" })).status, 400);
});

test("registration only accepts allowed redirect hosts", async () => {
  assert.equal((await register(["https://evil.example/cb"])).status, 400);
  assert.equal((await register(["http://claude.ai/cb"])).status, 400, "https only, except loopback");
  assert.equal((await register(["http://localhost:3334/callback"])).status, 201);
});

test("authorize refuses forged clients and unregistered redirects without redirecting", async () => {
  const forged = await fetch(`${base}/authorize?client_id=nope&redirect_uri=${encodeURIComponent(CLIENT_REDIRECT)}`, { redirect: "manual" });
  assert.equal(forged.status, 400);
  const { client_id: clientId } = (await (await register()).json()) as { client_id: string };
  const other = await fetch(`${base}/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent("https://claude.ai/other")}`, { redirect: "manual" });
  assert.equal(other.status, 400);
});

test("tokens from another secret, or refresh tokens used as access tokens, are refused", async () => {
  const otherAuth = createAuthServer({ ...config, xivauth: { ...config.xivauth!, authSecret: "y".repeat(40) } }, fake);
  fake.nextAccount = { userId: "u5", verifiedLodestoneIds: [OWNER_MAIN] };
  const { body } = await signIn();
  await assert.rejects(otherAuth.verifier.verifyAccessToken(String(body.access_token)));
  await assert.rejects(auth.verifier.verifyAccessToken(String(body.refresh_token)));
});

test("redirectAllowed handles wildcards and loopback", () => {
  assert.ok(redirectAllowed("https://a.b.example.com/x", ["*.example.com"]));
  assert.ok(!redirectAllowed("https://example.com.evil/x", ["*.example.com"]));
  assert.ok(redirectAllowed("http://127.0.0.1:9/cb", ["127.0.0.1"]));
  assert.ok(!redirectAllowed("https://claude.ai/cb#frag", ["claude.ai"]));
});

test("unverified Characters are never trusted", () => {
  assert.deepEqual(
    verifiedIds([
      { lodestone_id: 1, verified_at: "2026-01-01" },
      { lodestone_id: 2, verified: false },
      { lodestone_id: 3, verified_at: null }
    ]),
    ["1"]
  );
  assert.equal(identityForAccount("u", [], config).tier, "guest");
});

test("'my' means the Guest's own Main, and a Guest without one gets a clear message", () => {
  const deps = (identity: Deps["identity"]) => ({ identity }) as Deps;
  assert.equal(resolveCharacter(deps({ subject: "g", tier: "guest", lodestoneIds: ["555"] }), undefined), "555");
  assert.equal(resolveCharacter(deps({ subject: "g", tier: "guest", lodestoneIds: ["555"] }), "1"), "1");
  assert.throws(() => resolveCharacter(deps({ subject: "g", tier: "guest", lodestoneIds: [] }), undefined), /no verified Character/);
});

test("xivauth mode needs its secrets", () => {
  assert.throws(() => loadConfig({ TRANSPORT: "http" }), /AUTH_SECRET/);
  assert.throws(() => loadConfig({ TRANSPORT: "http", AUTH_SECRET: "short" }), /32/);
});
