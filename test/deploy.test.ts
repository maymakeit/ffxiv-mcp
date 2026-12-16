import { strict as assert } from "node:assert";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { healthBody } from "../src/health.js";
import { assertAnonymousRefused, triggerDeploy, waitForCommit } from "../scripts/deploy-lib.js";

type Call = { url: string; init?: RequestInit };
function fakeFetch(responses: Array<() => Response>) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next();
  }) as typeof fetch;
  return { fn, calls };
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });

test("health reports the deployed commit from SOURCE_COMMIT", () => {
  assert.equal(healthBody(loadConfig({ SOURCE_COMMIT: "abc123" })).commit, "abc123");
  assert.equal(healthBody(loadConfig({})).commit, null);
});

test("triggerDeploy sends the token as a bearer header and returns the deployment ids", async () => {
  const { fn, calls } = fakeFetch([json({ deployments: [{ deployment_uuid: "d1", resource_uuid: "r1" }] })]);
  assert.deepEqual(await triggerDeploy(fn, "https://coolify.example/api/v1/deploy?uuid=r1", "s3cret"), ["d1"]);
  assert.equal(new Headers(calls[0]?.init?.headers).get("authorization"), "Bearer s3cret");
});

test("triggerDeploy fails on a refused request without leaking the token", async () => {
  const { fn } = fakeFetch([() => new Response("Unauthenticated.", { status: 401 })]);
  await assert.rejects(triggerDeploy(fn, "https://coolify.example/api/v1/deploy?uuid=r1", "s3cret"), (err: Error) => {
    assert.match(err.message, /401/);
    assert.doesNotMatch(err.message, /s3cret/);
    return true;
  });
});

test("waitForCommit polls health until the new commit is live", async () => {
  let now = 0;
  const { fn, calls } = fakeFetch([
    json({ ok: true, commit: "old" }),
    () => new Response("bad gateway", { status: 502 }),
    json({ ok: true, commit: "new" })
  ]);
  await waitForCommit(fn, "https://ffxiv.example/healthz", "new", {
    timeoutMs: 60_000,
    intervalMs: 10_000,
    now: () => now,
    sleep: async (ms) => void (now += ms)
  });
  assert.equal(calls.length, 3);
});

test("waitForCommit gives up after the timeout and names the commit it saw", async () => {
  let now = 0;
  const { fn } = fakeFetch(Array.from({ length: 10 }, () => json({ ok: true, commit: "old" })));
  await assert.rejects(
    waitForCommit(fn, "https://ffxiv.example/healthz", "new", {
      timeoutMs: 30_000,
      intervalMs: 10_000,
      now: () => now,
      sleep: async (ms) => void (now += ms)
    }),
    /new.*old/
  );
});

test("assertAnonymousRefused passes on 401 and fails on anything else", async () => {
  await assertAnonymousRefused(fakeFetch([() => new Response("", { status: 401 })]).fn, "https://ffxiv.example/mcp");
  await assert.rejects(
    assertAnonymousRefused(fakeFetch([json({ jsonrpc: "2.0" })]).fn, "https://ffxiv.example/mcp"),
    /200/
  );
});

test("waitForCommit also accepts a newer commit that superseded this one", async () => {
  let now = 0;
  const { fn } = fakeFetch([json({ ok: true, commit: "old" }), json({ ok: true, commit: "newer" })]);
  const seen = await waitForCommit(fn, "https://ffxiv.example/healthz", "new", {
    timeoutMs: 60_000,
    intervalMs: 10_000,
    now: () => now,
    sleep: async (ms) => void (now += ms),
    supersededBy: async (c) => c === "newer"
  });
  assert.equal(seen, "newer");
});
