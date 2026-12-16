import { strict as assert } from "node:assert";
import { test } from "node:test";
import { findGear, formatWhen, type GearSources } from "../src/gear.js";
import { SourceError } from "../src/http.js";
import type { DatedGear } from "../src/sources/lodestone.js";

const at = (iso: string) => new Date(iso);

function dated(job: string | undefined, asOf: string | undefined, name = "Tudi Fruity", averageItemLevel?: number): DatedGear {
  return {
    gear: { lodestoneId: "1", name, world: "Omega", dataCenter: "", ...(job ? { job } : {}), ...(averageItemLevel !== undefined ? { averageItemLevel } : {}), slots: [], gear: [] },
    ...(asOf ? { asOf: at(asOf) } : {})
  };
}

/** Fake Sources that record what they were asked. Tomestone answers with its latest Gearset when it has no data for a Job. */
function sources(opts: {
  lodestone: DatedGear | Error;
  tomestone?: Record<string, DatedGear> | Error;
  tomestoneLatest?: string;
}): GearSources & { asked: (string | undefined)[] } {
  const asked: (string | undefined)[] = [];
  const s: GearSources & { asked: (string | undefined)[] } = {
    asked,
    lodestone: {
      async equippedGear() {
        if (opts.lodestone instanceof Error) throw opts.lodestone;
        return opts.lodestone;
      }
    }
  };
  const t = opts.tomestone;
  if (t) {
    s.tomestone = {
      async profile(_id, job) {
        asked.push(job);
        if (t instanceof Error) throw t;
        return (job && t[job]) || t[opts.tomestoneLatest ?? ""] || Object.values(t)[0]!;
      }
    };
  }
  return s;
}

test("without a Job, Main Job or Tomestone, the Lodestone's current gear is the answer", async () => {
  const r = await findGear(sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z") }), "1", {});
  assert.ok(r.found);
  assert.equal(r.source, "Lodestone");
  assert.equal(r.gear.job, "Warrior");
  assert.equal(r.asOf?.toISOString(), "2026-12-16T12:00:00.000Z");
});

test("without Tomestone, a Job other than the Lodestone's has no gear data", async () => {
  const r = await findGear(sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z") }), "1", { job: "pct" });
  assert.ok(!r.found);
  assert.equal(r.job, "Pictomancer");
  assert.match(r.message, /No gear data for Pictomancer/);
  assert.match(r.message, /Lodestone shows Warrior/);
  assert.doesNotMatch(r.message, /install|plugin/i);
});

test("a Job the Lodestone doesn't show comes from Tomestone, asked for by name", async () => {
  const s = sources({
    lodestone: dated("Warrior", "2026-12-16T12:00:00Z"),
    tomestone: { Pictomancer: dated("Pictomancer", "2026-12-10T00:00:00Z") }
  });
  const r = await findGear(s, "1", { job: "pictomancer" });
  assert.deepEqual(s.asked, ["Pictomancer"]);
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
  assert.equal(r.gear.job, "Pictomancer");
  assert.equal(r.asOf?.toISOString(), "2026-12-10T00:00:00.000Z");
});

test("when Tomestone answers with another Job, it has no gear for the one asked", async () => {
  const s = sources({
    lodestone: dated("Warrior", "2026-12-16T12:00:00Z"),
    tomestone: { Pictomancer: dated("Pictomancer", "2026-12-10T00:00:00Z") },
    tomestoneLatest: "Pictomancer"
  });
  const r = await findGear(s, "1", { job: "Dancer" });
  assert.ok(!r.found);
  assert.match(r.message, /No gear data for Dancer/);
  assert.match(r.message, /Tomestone has no Dancer Gearset/);
  assert.doesNotMatch(r.message, /install|plugin/i);
});

test("when both Sources have the Job, the higher average item level wins", async () => {
  const higherTomestone = await findGear(
    sources({
      lodestone: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 720),
      tomestone: { Warrior: dated("Warrior", "2026-12-01T00:00:00Z", "Tudi Fruity", 730) }
    }),
    "1",
    { job: "WAR" }
  );
  assert.ok(higherTomestone.found);
  assert.equal(higherTomestone.source, "Tomestone");
  assert.ok(higherTomestone.notes.some((n) => /Lodestone also has Warrior gear, average item level 720/.test(n)));
  assert.ok(higherTomestone.notes.some((n) => /Tomestone's is higher \(730\)/.test(n)));

  const higherLodestone = await findGear(
    sources({
      lodestone: dated("Warrior", "2026-12-01T00:00:00Z", "Tudi Fruity", 730),
      tomestone: { Warrior: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 720) }
    }),
    "1",
    { job: "Warrior" }
  );
  assert.ok(higherLodestone.found);
  assert.equal(higherLodestone.source, "Lodestone");
});

test("each Source that has the Job reports its average item level", async () => {
  const r = await findGear(
    sources({
      lodestone: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 720),
      tomestone: { Warrior: dated("Warrior", "2026-12-10T00:00:00Z", "Tudi Fruity", 730) }
    }),
    "1",
    { job: "Warrior" }
  );
  assert.ok(r.found);
  assert.deepEqual(
    r.compared.map((c) => [c.source, c.averageItemLevel]),
    [
      ["Tomestone", 730],
      ["Lodestone", 720]
    ]
  );
});

test("on equal average item level, the newest wins", async () => {
  const r = await findGear(
    sources({
      lodestone: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 720),
      tomestone: { Warrior: dated("Warrior", "2026-12-16T12:30:00Z", "Tudi Fruity", 720) }
    }),
    "1",
    { job: "Warrior" }
  );
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
});

test("gear with no average item level loses to gear that has one", async () => {
  const r = await findGear(
    sources({ lodestone: dated("Warrior", "2026-12-01T00:00:00Z", "Tudi Fruity", 700), tomestone: { Warrior: dated("Warrior", "2026-12-16T12:00:00Z") } }),
    "1",
    { job: "Warrior" }
  );
  assert.ok(r.found);
  assert.equal(r.source, "Lodestone");
});

test("with no Job, the Main Job is used", async () => {
  const s = sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: { Pictomancer: dated("Pictomancer", "2026-12-10T00:00:00Z") } });
  const r = await findGear(s, "1", { mainJob: "Pictomancer" });
  assert.deepEqual(s.asked, ["Pictomancer"]);
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
  assert.ok(r.notes.some((n) => /Main Job/.test(n)));
});

test("when no Source has the Main Job, the latest Gearset is shown instead", async () => {
  const noToken = await findGear(sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z") }), "1", { mainJob: "Pictomancer" });
  assert.ok(noToken.found);
  assert.equal(noToken.source, "Lodestone");
  assert.equal(noToken.gear.job, "Warrior");
  assert.ok(noToken.notes.some((n) => /No Source has gear for the Main Job, Pictomancer/.test(n)));

  // Tomestone ignores a Job it has no data for and answers with its latest Gearset: that answer is reused.
  const s = sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: { Dancer: dated("Dancer", "2026-12-16T13:00:00Z") } });
  const r = await findGear(s, "1", { mainJob: "Pictomancer" });
  assert.deepEqual(s.asked, ["Pictomancer"], "no second call");
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
  assert.equal(r.gear.job, "Dancer");
});

test("an asked Job beats the Main Job", async () => {
  const s = sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: { Pictomancer: dated("Pictomancer", "2026-12-10T00:00:00Z") } });
  const r = await findGear(s, "1", { job: "Warrior", mainJob: "Pictomancer" });
  assert.deepEqual(s.asked, ["Warrior"]);
  assert.ok(r.found);
  assert.equal(r.source, "Lodestone");
});

test("with no Job and no Main Job and no item levels, the most recently updated Gearset wins", async () => {
  const s = sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: { Pictomancer: dated("Pictomancer", "2026-12-16T13:00:00Z") } });
  const r = await findGear(s, "1", {});
  assert.deepEqual(s.asked, [undefined]);
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
  assert.equal(r.gear.job, "Pictomancer");
});

test("with no Job and no Main Job, the higher average item level wins across Jobs", async () => {
  const s = sources({
    lodestone: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 730),
    tomestone: { Pictomancer: dated("Pictomancer", "2026-12-16T13:00:00Z", "Tudi Fruity", 710) }
  });
  const r = await findGear(s, "1", {});
  assert.ok(r.found);
  assert.equal(r.source, "Lodestone");
  assert.equal(r.gear.job, "Warrior");
  assert.ok(r.notes.some((n) => /Tomestone also has Pictomancer gear, average item level 710.*the Lodestone's is higher \(730\)/.test(n)));
});

test("when no Source has the Main Job, the Gearset with the higher average item level is shown", async () => {
  const r = await findGear(
    sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z", "Tudi Fruity", 730), tomestone: { Dancer: dated("Dancer", "2026-12-16T13:00:00Z", "Tudi Fruity", 700) } }),
    "1",
    { mainJob: "Pictomancer" }
  );
  assert.ok(r.found);
  assert.equal(r.gear.job, "Warrior");
  assert.ok(r.notes.some((n) => /highest average item level/.test(n)));
});

test("a Tomestone failure falls back to the Lodestone, with a note", async () => {
  const err = new SourceError("Tomestone", 429, "Tomestone's rate limit is nearly used up; try again in 30 seconds.");
  const r = await findGear(sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: err }), "1", { job: "Warrior" });
  assert.ok(r.found);
  assert.equal(r.source, "Lodestone");
  assert.ok(r.notes.some((n) => /try again in 30 seconds/.test(n)));

  const none = await findGear(sources({ lodestone: dated("Warrior", "2026-12-16T12:00:00Z"), tomestone: err }), "1", { job: "Paladin" });
  assert.ok(!none.found);
  assert.match(none.message, /try again in 30 seconds/);
});

test("a Lodestone failure still answers from Tomestone, and fails only when nothing answers", async () => {
  const lodeErr = new SourceError("Lodestone", 404, "The Lodestone has no Character with ID 1.");
  const r = await findGear(sources({ lodestone: lodeErr, tomestone: { Warrior: dated("Warrior", "2026-12-10T00:00:00Z") } }), "1", { job: "Warrior" });
  assert.ok(r.found);
  assert.equal(r.source, "Tomestone");
  assert.ok(r.notes.some((n) => /no Character with ID 1/.test(n)));
  await assert.rejects(() => findGear(sources({ lodestone: lodeErr }), "1", {}), /no Character with ID 1/);
  await assert.rejects(() => findGear(sources({ lodestone: lodeErr, tomestone: new SourceError("Tomestone", 404, "nope") }), "1", {}), /no Character with ID 1/);
});

test("times are shown in UTC with how long ago", () => {
  const now = Date.UTC(2026, 11, 16, 12);
  assert.equal(formatWhen(at("2026-12-16T11:58:00Z"), now), "2026-12-16 11:58 UTC (2 minutes ago)");
  assert.equal(formatWhen(at("2026-12-16T09:00:00Z"), now), "2026-12-16 09:00 UTC (3 hours ago)");
  assert.equal(formatWhen(at("2026-12-15T02:00:00Z"), now), "2026-12-15 02:00 UTC (1 day ago)");
  assert.equal(formatWhen(at("2026-12-16T12:00:00Z"), now), "2026-12-16 12:00 UTC (just now)");
  assert.equal(formatWhen(undefined, now), "an unknown time");
});
