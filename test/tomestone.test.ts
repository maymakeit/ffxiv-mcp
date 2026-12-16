import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { knownJob, normaliseJob, sameJob } from "../src/jobs.js";
import { SourceError } from "../src/http.js";
import { parseAttributeText, parseTomestoneProfile, Tomestone } from "../src/sources/tomestone.js";

// Shaped as docs/research/per-job-gear-and-materia.md records the live answer (2026-12-16).
const raw = readFileSync(new URL("./fixtures/tomestone-profile-warrior.json", import.meta.url), "utf8");
const fixture = () => JSON.parse(raw) as unknown;

test("Job names are normalised to Tomestone's capitalised English name", () => {
  assert.equal(normaliseJob("warrior"), "Warrior");
  assert.equal(normaliseJob("WAR"), "Warrior");
  assert.equal(normaliseJob(" dark   knight "), "Dark Knight");
  assert.equal(normaliseJob("pct"), "Pictomancer");
  assert.equal(normaliseJob("Soul of the Black Mage".replace(/^Soul of the /, "")), "Black Mage");
  // A Job we don't list yet still goes through, title-cased; Tomestone's answer is checked anyway.
  assert.equal(normaliseJob("future job"), "Future Job");
  assert.equal(knownJob("Pictomacer"), undefined);
  assert.equal(knownJob("blm"), "Black Mage");
});

test("sameJob compares Jobs however they are written", () => {
  assert.ok(sameJob("WAR", "Warrior"));
  assert.ok(sameJob("warrior", "Warrior"));
  assert.ok(!sameJob("Marauder", "Warrior"));
  assert.ok(!sameJob(undefined, "Warrior"));
});

test("a Materia's attributeText becomes a stat and value", () => {
  assert.deepEqual(parseAttributeText("CRIT+54"), { stat: "CRIT", value: 54 });
  assert.deepEqual(parseAttributeText("DH +54"), { stat: "DH", value: 54 });
  assert.deepEqual(parseAttributeText("Something new"), { stat: "Something new" });
  assert.deepEqual(parseAttributeText(""), {});
  assert.deepEqual(parseAttributeText(undefined), {});
});

test("parseTomestoneProfile reads the Character, Job, update time and gear with Materia", () => {
  const p = parseTomestoneProfile(fixture(), "1");
  assert.equal(p.asOf?.toISOString(), "2026-12-15T02:00:00.000Z");
  const g = p.gear;
  assert.equal(g.lodestoneId, "1");
  assert.equal(g.name, "Tudi Fruity");
  assert.equal(g.world, "Omega");
  assert.equal(g.dataCenter, "");
  assert.equal(g.job, "Warrior");
  assert.equal(g.level, 100);
  assert.equal(g.averageItemLevel, 785);
  assert.deepEqual(g.slots, [0, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual(
    g.gear.map((x) => x.slotName),
    ["Main hand", "Head", "Body", "Hands", "Legs", "Feet", "Earrings", "Necklace", "Bracelets", "Ring", "Ring", "Soul crystal"]
  );
  assert.deepEqual(g.gear[0], {
    slot: 0,
    slotName: "Main hand",
    name: "Archeo Kingdom Battleaxe",
    category: "Marauder's Arm",
    itemLevel: 790,
    dyes: [],
    materia: [
      { name: "Savage Aim Materia XII", stat: "CRIT", value: 54 },
      { name: "Savage Might Materia XII", stat: "DET", value: 54 }
    ]
  });
  assert.deepEqual(g.gear[6]!.materia, [{ name: "Odd Materia", stat: "Something new" }]);
  assert.deepEqual(g.gear[11]!.materia, []);
});

test("parseTomestoneProfile puts a shield in the off hand", () => {
  const data = fixture() as { profile: { currentGearSetAndAttributes: { gearSet: { gear: unknown[] } } } };
  data.profile.currentGearSetAndAttributes.gearSet.gear.splice(1, 0, {
    item: { id: 49679, name: "Archeo Kingdom Shield", itemLevel: 790, categoryName: "Shield", categoryId: 11 },
    materia: []
  });
  const g = parseTomestoneProfile(data, "1").gear;
  assert.equal(g.gear[1]!.slot, 1);
  assert.equal(g.gear[1]!.slotName, "Off hand");
  assert.equal(g.gear.filter((x) => x.slotName === "Ring").length, 2);
});

test("parseTomestoneProfile copes with a profile without gear or update time", () => {
  const p = parseTomestoneProfile({ name: "Tudi Fruity", world: "Omega", profile: {} }, "1");
  assert.equal(p.asOf, undefined);
  assert.equal(p.gear.job, undefined);
  assert.deepEqual(p.gear.gear, []);
  assert.throws(() => parseTomestoneProfile("nope", "1"), /not a Character profile/);
});

// --- the client: fetch, cache and rate limit ---

type Call = { url: string; headers: Record<string, string> };

function fakeFetch(respond: (url: URL) => { status?: number; body?: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const r = respond(url);
    return new Response(JSON.stringify(r.body ?? fixture()), { status: r.status ?? 200, headers: { "content-type": "application/json", ...r.headers } });
  }) as typeof fetch;
  return { fn, calls };
}

function client(respond: Parameters<typeof fakeFetch>[0], clock = { t: Date.UTC(2026, 11, 16, 12) }) {
  const f = fakeFetch(respond);
  const tomestone = new Tomestone({ token: "secret-token", userAgent: "test-agent", fetch: f.fn, now: () => clock.t });
  return { tomestone, calls: f.calls, clock };
}

test("the client asks for the Job by name, with the token and Accept: application/json", async () => {
  const { tomestone, calls } = client(() => ({}));
  const p = await tomestone.profile("1", "Dark Knight");
  assert.equal(p.gear.job, "Warrior");
  assert.equal(calls.length, 1);
  const url = new URL(calls[0]!.url);
  assert.equal(url.origin + url.pathname, "https://tomestone.gg/api/character/profile/1");
  assert.equal(url.searchParams.get("job"), "Dark Knight");
  assert.equal(calls[0]!.headers.authorization, "Bearer secret-token");
  assert.equal(calls[0]!.headers.accept, "application/json");
  assert.equal(calls[0]!.headers["user-agent"], "test-agent");
});

test("without a Job the client asks for the latest Gearset", async () => {
  const { tomestone, calls } = client(() => ({}));
  await tomestone.profile("1", undefined);
  assert.equal(new URL(calls[0]!.url).searchParams.has("job"), false);
});

test("answers are cached for 10 minutes per Character and Job", async () => {
  const { tomestone, calls, clock } = client(() => ({}));
  await tomestone.profile("1", "Warrior");
  await tomestone.profile("1", "Warrior");
  assert.equal(calls.length, 1);
  await tomestone.profile("1", "Paladin");
  await tomestone.profile("2", "Warrior");
  await tomestone.profile("1", undefined);
  assert.equal(calls.length, 4);
  clock.t += 9 * 60_000;
  await tomestone.profile("1", "Warrior");
  assert.equal(calls.length, 4);
  clock.t += 61_000;
  await tomestone.profile("1", "Warrior");
  assert.equal(calls.length, 5);
});

test("the client backs off when x-ratelimit-remaining runs low, and serves the cache meanwhile", async () => {
  let remaining = 10;
  const { tomestone, calls, clock } = client(() => ({ headers: { "x-ratelimit-limit": "60", "x-ratelimit-remaining": String(remaining--) } }));
  for (const id of ["1", "2", "3", "4", "5"]) await tomestone.profile(id, undefined); // remaining 10 → 6
  await tomestone.profile("6", undefined); // reports 5 left: the reserve
  assert.equal(calls.length, 6);
  await assert.rejects(
    () => tomestone.profile("7", undefined),
    (e: unknown) => e instanceof SourceError && e.status === 429 && /try again in 60 seconds/.test(e.message)
  );
  assert.equal(calls.length, 6, "no request while backing off");
  await tomestone.profile("1", undefined); // still cached
  clock.t += 30_000;
  await assert.rejects(() => tomestone.profile("7", undefined), /try again in 30 seconds/);
  clock.t += 30_000;
  remaining = 59;
  await tomestone.profile("7", undefined);
  assert.equal(calls.length, 7);
});

test("a 429 pauses the client for Retry-After seconds", async () => {
  let status = 429;
  const { tomestone, calls, clock } = client(() => ({ status, body: { message: "Too Many Attempts." }, headers: { "retry-after": "20", "x-ratelimit-remaining": "0" } }));
  await assert.rejects(() => tomestone.profile("1", undefined), /rate limit/i);
  await assert.rejects(() => tomestone.profile("1", undefined), /try again in 20 seconds/);
  assert.equal(calls.length, 1);
  clock.t += 20_000;
  status = 200;
  await tomestone.profile("1", undefined);
  assert.equal(calls.length, 2);
});

test("Tomestone's errors become readable messages without the token", async () => {
  const cases: [number, unknown, RegExp][] = [
    [404, { message: "Not found" }, /no Character with Lodestone ID 1/],
    [403, { error: "This character's gear is hidden." }, /hidden/],
    [401, { message: "Unauthenticated." }, /token/],
    [503, "oops", /HTTP 503/]
  ];
  for (const [status, body, message] of cases) {
    const { tomestone } = client(() => ({ status, body }));
    await assert.rejects(
      () => tomestone.profile("1", undefined),
      (e: unknown) => e instanceof SourceError && e.source === "Tomestone" && message.test(e.message) && !e.message.includes("secret-token")
    );
  }
});
