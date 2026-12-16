import { strict as assert } from "node:assert";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { RateLimiter } from "../src/ratelimit.js";
import { parseSearch } from "../src/sources/lodestone.js";

test("parseSearch reads Lodestone search entries", () => {
  const html = `<div class="entry"><a href="/lodestone/character/61175545/" class="entry__link"><div class="entry__box entry__box--world"><p class="entry__name">Kaz Wolfe</p><p class="entry__world"><i></i>Balmung [Crystal]</p></div></a></div>`;
  assert.deepEqual(parseSearch(html), [{ lodestoneId: "61175545", name: "Kaz Wolfe", world: "Balmung", dataCenter: "Crystal" }]);
});

test("guests are rate limited, owners are not", () => {
  let now = 0;
  const limiter = new RateLimiter(2, () => now);
  const guest = { subject: "g", tier: "guest" as const, lodestoneIds: [] };
  const owner = { subject: "o", tier: "owner" as const, lodestoneIds: [] };
  limiter.check(guest);
  limiter.check(guest);
  assert.throws(() => limiter.check(guest), /Rate limit/);
  for (let i = 0; i < 10; i++) limiter.check(owner);
  now = 61_000;
  limiter.check(guest);
});

test("anonymous HTTP is refused off localhost", () => {
  assert.throws(() => loadConfig({ TRANSPORT: "http", AUTH_MODE: "none", HOST: "0.0.0.0" }), /only allowed/);
  assert.equal(loadConfig({ TRANSPORT: "http", AUTH_MODE: "none", HOST: "127.0.0.1" }).authMode, "none");
});

test("the first owner Lodestone ID is the Main", () => {
  assert.deepEqual(loadConfig({ OWNER_LODESTONE_IDS: "123, 456" }).ownerLodestoneIds, ["123", "456"]);
  assert.throws(() => loadConfig({ OWNER_LODESTONE_IDS: "abc" }), /numeric/);
});

test("Main Jobs are configured per Owner Character, by Job name or abbreviation", () => {
  const config = loadConfig({ OWNER_LODESTONE_IDS: "41311566,456", OWNER_MAIN_JOBS: "41311566:pictomancer, 456:WAR" });
  assert.deepEqual(config.ownerMainJobs, { "41311566": "Pictomancer", "456": "Warrior" });
  assert.deepEqual(loadConfig({}).ownerMainJobs, {});
  assert.throws(() => loadConfig({ OWNER_LODESTONE_IDS: "1", OWNER_MAIN_JOBS: "1:Pictomacer" }), /not a Job/);
  assert.throws(() => loadConfig({ OWNER_LODESTONE_IDS: "1", OWNER_MAIN_JOBS: "Pictomancer" }), /<Lodestone ID>:<Job>/);
  assert.throws(() => loadConfig({ OWNER_LODESTONE_IDS: "1", OWNER_MAIN_JOBS: "2:Warrior" }), /not in OWNER_LODESTONE_IDS/);
});

test("the Tomestone token is optional and trimmed", () => {
  assert.equal(loadConfig({}).tomestoneToken, undefined);
  assert.equal(loadConfig({ TOMESTONE_API_TOKEN: "  " }).tomestoneToken, undefined);
  assert.equal(loadConfig({ TOMESTONE_API_TOKEN: " abc|123\n" }).tomestoneToken, "abc|123");
});
