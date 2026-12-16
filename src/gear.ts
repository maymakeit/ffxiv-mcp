/**
 * Which Source answers a gear request. The Lodestone only has the Job the Character last logged
 * out on; Tomestone keeps a Gearset per Job it has seen. When both have the same Job, the higher
 * average item level wins (the newest on a tie), and the answer always says which Source it came
 * from and when, and each Source's average item level.
 */
import { normaliseJob, sameJob } from "./jobs.js";
import type { DatedGear, EquippedGear } from "./sources/lodestone.js";

export type GearSourceName = "Lodestone" | "Tomestone";

export interface GearSources {
  lodestone: { equippedGear(lodestoneId: string, signal?: AbortSignal): Promise<DatedGear> };
  /** Missing when no Tomestone token is configured. */
  tomestone?: { profile(lodestoneId: string, job: string | undefined, signal?: AbortSignal): Promise<DatedGear> };
}

/** One Source's Gearset that was in the running, best first. */
export interface ComparedGear {
  source: GearSourceName;
  job?: string;
  asOf?: Date;
  averageItemLevel?: number;
}

export type GearOutcome =
  | { found: true; source: GearSourceName; asOf?: Date; gear: EquippedGear; compared: ComparedGear[]; notes: string[] }
  | { found: false; job: string; message: string; notes: string[] };

const SOURCE_TEXT: Record<GearSourceName, string> = { Lodestone: "the Lodestone", Tomestone: "Tomestone" };

const reason = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : "");

/**
 * The gear for `job` (as asked, in any spelling), else the Character's Main Job, else whichever
 * Gearset was updated most recently.
 */
export async function findGear(sources: GearSources, lodestoneId: string, opts: { job?: string; mainJob?: string }, signal?: AbortSignal): Promise<GearOutcome> {
  const wanted = opts.job ? normaliseJob(opts.job) : opts.mainJob;
  const [lodestone, tomestone] = await Promise.allSettled([
    sources.lodestone.equippedGear(lodestoneId, signal),
    sources.tomestone ? sources.tomestone.profile(lodestoneId, wanted, signal) : Promise.reject(new Error("not configured"))
  ]);
  const notes: string[] = [];

  const pick = (job: string | undefined) => {
    const found: { source: GearSourceName; dated: DatedGear }[] = [];
    if (lodestone.status === "fulfilled" && (!job || sameJob(lodestone.value.gear.job, job))) found.push({ source: "Lodestone", dated: lodestone.value });
    if (tomestone.status === "fulfilled" && (!job || sameJob(tomestone.value.gear.job, job))) found.push({ source: "Tomestone", dated: tomestone.value });
    // For the same Job, the higher average item level first; otherwise (and on a tie) the newest first.
    // A missing value counts as lowest; on a full tie the Lodestone (listed first) stays first.
    const ilvl = (d: DatedGear) => d.gear.averageItemLevel ?? -Infinity;
    const time = (d: DatedGear) => d.asOf?.getTime() ?? -Infinity;
    return found.sort((a, b) => {
      if (sameJob(a.dated.gear.job, b.dated.gear.job) && ilvl(b.dated) !== ilvl(a.dated)) return ilvl(b.dated) - ilvl(a.dated);
      return time(b.dated) - time(a.dated);
    });
  };
  let candidates = pick(wanted);
  if (!opts.job && opts.mainJob) {
    if (candidates.length) notes.push(`No Job was asked for, so this is the Character's Main Job, ${opts.mainJob}.`);
    else {
      // The Main Job is only a default: show the latest Gearset rather than nothing. Tomestone has
      // already answered with its latest when it had no Main Job data, so no second call is needed.
      candidates = pick(undefined);
      if (candidates.length) notes.push(`No Source has gear for the Main Job, ${opts.mainJob}, so this is the most recently updated Gearset instead.`);
    }
  }

  if (lodestone.status === "rejected") notes.push(`The Lodestone could not be read: ${reason(lodestone)}`);
  if (sources.tomestone && tomestone.status === "rejected") notes.push(`Tomestone could not be read: ${reason(tomestone)}`);

  const [winner, other] = candidates;
  if (winner) {
    if (other) {
      const level = (n: number | undefined) => (n === undefined ? "unknown" : String(n));
      const byLevel = sameJob(winner.dated.gear.job, other.dated.gear.job) && (winner.dated.gear.averageItemLevel ?? -Infinity) !== (other.dated.gear.averageItemLevel ?? -Infinity);
      notes.push(
        `${SOURCE_TEXT[other.source][0]!.toUpperCase()}${SOURCE_TEXT[other.source].slice(1)} also has ${other.dated.gear.job ?? "this"} gear, average item level ${level(other.dated.gear.averageItemLevel)}, from ${formatWhen(other.dated.asOf)}; ${SOURCE_TEXT[winner.source]}'s is ${byLevel ? `higher (${level(winner.dated.gear.averageItemLevel)})` : "newer"}.`
      );
    }
    const compared = candidates.map(({ source, dated: d }) => ({
      source,
      ...(d.gear.job ? { job: d.gear.job } : {}),
      ...(d.asOf ? { asOf: d.asOf } : {}),
      ...(d.gear.averageItemLevel !== undefined ? { averageItemLevel: d.gear.averageItemLevel } : {})
    }));
    return { found: true, source: winner.source, ...(winner.dated.asOf ? { asOf: winner.dated.asOf } : {}), gear: winner.dated.gear, compared, notes };
  }

  // Nothing to show. With no Source answering at all, that is an error, not "no data".
  if (lodestone.status === "rejected" && tomestone.status === "rejected") throw lodestone.reason;

  const job = wanted!; // without a wanted Job, any answer is a candidate
  const name = lodestone.status === "fulfilled" ? lodestone.value.gear.name : tomestone.status === "fulfilled" ? tomestone.value.gear.name : `Lodestone ID ${lodestoneId}`;
  const why: string[] = [];
  if (lodestone.status === "fulfilled") {
    why.push(`the Lodestone shows ${lodestone.value.gear.job ?? "another Job"}, the Job the Character last logged out on`);
  }
  if (!sources.tomestone) why.push("Tomestone isn't available on this server");
  else if (tomestone.status === "fulfilled") {
    why.push(`Tomestone has no ${job} Gearset for this Character${tomestone.value.gear.job ? ` (its latest is ${tomestone.value.gear.job})` : ""}`);
  }
  const failures = notes.filter((n) => / could not be read: /.test(n));
  const message = `No gear data for ${job} for ${name}: ${why.join(", and ")}.${failures.length ? ` ${failures.join(" ")}` : ""}`;
  return { found: false, job, message, notes: notes.filter((n) => !failures.includes(n)) };
}

const ago = (ms: number): string => {
  const units: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"]
  ];
  for (const [size, unit] of units) {
    const n = Math.floor(ms / size);
    if (n >= 1) return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  }
  return "just now";
};

/** "2026-12-16 09:00 UTC (3 hours ago)". */
export function formatWhen(date: Date | undefined, now: number = Date.now()): string {
  if (!date) return "an unknown time";
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC (${ago(now - date.getTime())})`;
}
