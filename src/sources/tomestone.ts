/**
 * Tomestone.gg's documented API (https://tomestone.gg/api/documentation), read with the Owner's
 * personal API token. It keeps a Gearset per Job for Characters it has seen, which the Lodestone
 * cannot give. Only the JSON API is used, with Accept: application/json; the HTML site has a bot
 * wall that we never bypass. See docs/research/per-job-gear-and-materia.md.
 */
import { defaultMessage, SourceError } from "../http.js";
import { averageItemLevel, GEAR_SLOTS, type DatedGear, type EquippedGear, type Materia } from "./lodestone.js";

const BASE = "https://tomestone.gg/api";
const SOURCE = "Tomestone";
/** Answers are kept this long per Character and Job. */
export const CACHE_MS = 10 * 60_000;
/** Stop asking when this few requests are left in Tomestone's minute (60 a minute per token). */
export const RATE_RESERVE = 5;
const MAX_CACHED = 1000;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

/** "CRIT+54" → stat "CRIT", value 54. Text without "+N" is kept as the stat. */
export function parseAttributeText(text: string | undefined): Pick<Materia, "stat" | "value"> {
  const t = text?.trim();
  if (!t) return {};
  const m = /^(.+?)\s*\+\s*(\d+)$/.exec(t);
  return m ? { stat: m[1]!, value: Number(m[2]) } : { stat: t };
}

/** ItemUICategory IDs that name a slot, as Tomestone reports them (categoryId), and the same by name. */
const CATEGORY_SLOTS: Record<number, number> = { 11: 1, 34: 2, 35: 3, 37: 4, 36: 6, 38: 7, 41: 8, 40: 9, 42: 10, 43: 11, 62: 13 };
const CATEGORY_NAME_SLOTS: Record<string, number> = {
  shield: 1,
  head: 2,
  body: 3,
  hands: 4,
  legs: 6,
  feet: 7,
  earrings: 8,
  necklace: 9,
  bracelets: 10,
  ring: 11,
  "soul crystal": 13
};

/**
 * Tomestone lists gear without slot names: the weapon first, an off hand only for shield (and
 * tool) Jobs, then armour, accessories and the soul crystal. Slots come from the item category.
 */
function slotOf(categoryId: number | undefined, categoryName: string | undefined, index: number, taken: Set<number>): number {
  let slot = (categoryId !== undefined ? CATEGORY_SLOTS[categoryId] : undefined) ?? (categoryName ? CATEGORY_NAME_SLOTS[categoryName.toLowerCase()] : undefined);
  if (slot === undefined) slot = index === 0 || !taken.has(0) ? 0 : 1; // weapon categories vary per Job ("Marauder's Arm")
  if (slot === 11 && taken.has(11)) slot = 12;
  return slot;
}

/** The gear Tomestone has for one Job: `profile.currentGearSetAndAttributes.gearSet.gear[]`, dated by `profile.lastUpdated`. */
export function parseTomestoneProfile(data: unknown, lodestoneId: string): DatedGear {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new SourceError(SOURCE, 200, "Tomestone returned something that is not a Character profile.");
  const top = data as Json;
  const profile = obj(top.profile);
  const job = obj(profile.currentJob);
  const items = obj(obj(profile.currentGearSetAndAttributes).gearSet).gear;
  const taken = new Set<number>();
  const gear: EquippedGear["gear"] = [];
  (Array.isArray(items) ? items : []).forEach((entry, index) => {
    const item = obj(obj(entry).item);
    const name = str(item.name);
    if (!name) return;
    const category = str(item.categoryName) ?? "";
    const slot = slotOf(num(item.categoryId), category, index, taken);
    taken.add(slot);
    const rawMateria = obj(entry).materia;
    const materia = (Array.isArray(rawMateria) ? rawMateria : []).flatMap((m): Materia[] => {
      const mname = str(obj(obj(m).item).name);
      return mname ? [{ name: mname, ...parseAttributeText(str(obj(m).attributeText)) }] : [];
    });
    const itemLevel = num(item.itemLevel);
    gear.push({ slot, slotName: GEAR_SLOTS[slot] ?? `Slot ${slot}`, name, category, ...(itemLevel !== undefined ? { itemLevel } : {}), dyes: [], materia });
  });
  const updated = num(profile.lastUpdated ?? top.lastUpdated);
  const jobName = str(job.name);
  const level = num(job.level);
  const average = averageItemLevel(gear);
  return {
    gear: {
      lodestoneId,
      name: str(top.name) ?? str(profile.name) ?? `Lodestone ID ${lodestoneId}`,
      world: str(top.world) ?? str(top.server) ?? "",
      dataCenter: str(top.dataCenter) ?? "",
      ...(jobName ? { job: jobName } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(average !== undefined ? { averageItemLevel: average } : {}),
      slots: [...taken].sort((a, b) => a - b),
      gear
    },
    // A Unix timestamp; accept milliseconds too, in case that ever changes.
    ...(updated !== undefined ? { asOf: new Date(updated < 1e12 ? updated * 1000 : updated) } : {})
  };
}

export interface TomestoneOptions {
  token: string;
  userAgent: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export class Tomestone {
  private readonly cache = new Map<string, { at: number; value: DatedGear }>();
  private pausedUntil = 0;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly opts: TomestoneOptions) {
    this.fetchFn = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /**
   * The Gearset Tomestone has for `job` (its capitalised English name), or its latest one when
   * `job` is undefined. Tomestone ignores a Job it has no data for and answers with the latest
   * Gearset instead, so callers must check the returned gear's `job`.
   */
  async profile(lodestoneId: string, job: string | undefined, signal?: AbortSignal): Promise<DatedGear> {
    const key = `${lodestoneId}|${job ?? ""}`;
    const t = this.now();
    const hit = this.cache.get(key);
    if (hit && t - hit.at < CACHE_MS) return hit.value;
    if (t < this.pausedUntil) {
      throw new SourceError(SOURCE, 429, `Tomestone's rate limit is nearly used up; try again in ${Math.ceil((this.pausedUntil - t) / 1000)} seconds.`);
    }

    const url = new URL(`${BASE}/character/profile/${encodeURIComponent(lodestoneId)}`);
    if (job) url.searchParams.set("job", job);
    const signals = [AbortSignal.timeout(20_000)];
    if (signal) signals.push(signal);
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        headers: { Accept: "application/json", Authorization: `Bearer ${this.opts.token}`, "User-Agent": this.opts.userAgent },
        signal: AbortSignal.any(signals)
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") throw new SourceError(SOURCE, 0, "Tomestone did not answer within 20 seconds. Try again later.");
      throw new SourceError(SOURCE, 0, `Could not reach Tomestone: ${(error as Error).message}`);
    }
    this.watchRateLimit(response);

    const raw = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      body = undefined;
    }
    if (!response.ok) throw new SourceError(SOURCE, response.status, this.describeError(response.status, body, lodestoneId));
    if (body === undefined) throw new SourceError(SOURCE, response.status, "Tomestone returned something that is not JSON.");

    const value = parseTomestoneProfile(body, lodestoneId);
    if (this.cache.size >= MAX_CACHED) this.sweep(t);
    this.cache.set(key, { at: t, value });
    return value;
  }

  /** Back off before the token's 60 a minute run out, so a burst of Guests can't use them all. */
  private watchRateLimit(response: Response): void {
    const remaining = num(response.headers.get("x-ratelimit-remaining") ?? undefined);
    if (response.status !== 429 && (remaining === undefined || remaining > RATE_RESERVE)) return;
    const retryAfter = num(response.headers.get("retry-after") ?? undefined);
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + (retryAfter ?? 60) * 1000);
  }

  private describeError(status: number, body: unknown, lodestoneId: string): string {
    const message = `${str(obj(body).error) ?? ""} ${str(obj(body).message) ?? ""}`;
    if (status === 404) return `Tomestone has no Character with Lodestone ID ${lodestoneId}.`;
    if (status === 403 && /hidden/i.test(message)) return "The Character's owner has hidden this data on Tomestone.";
    if (status === 401 || status === 403) return `Tomestone refused this server's API token (HTTP ${status}); the Owner needs to renew TOMESTONE_API_TOKEN.`;
    if (status === 429) return "Tomestone is rate limiting us. Wait a minute and try again.";
    return defaultMessage(SOURCE, status);
  }

  private sweep(t: number): void {
    for (const [k, v] of this.cache) if (t - v.at >= CACHE_MS) this.cache.delete(k);
    if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
  }
}
