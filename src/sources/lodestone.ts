/**
 * The Lodestone (Square Enix's official site). It has no API, so this scrapes the character
 * search page, the character page and its gear tooltips. Kept deliberately small: if Square Enix
 * changes the HTML, only the parse* functions break.
 */
import * as cheerio from "cheerio";
import { fetchSource, fetchSourceDated, HOUR } from "../http.js";

const BASE = "https://na.finalfantasyxiv.com/lodestone";
const SOURCE = "Lodestone";

export interface CharacterHit {
  lodestoneId: string;
  name: string;
  world: string;
  dataCenter: string;
}

export function parseSearch(html: string): CharacterHit[] {
  const $ = cheerio.load(html);
  const hits: CharacterHit[] = [];
  $("a.entry__link").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const id = /\/lodestone\/character\/(\d+)\//.exec(href)?.[1];
    const name = $(el).find(".entry__name").text().trim();
    const worldText = $(el).find(".entry__world").text().trim(); // "Zodiark [Light]"
    const m = /^(.+?)\s*\[(.+)\]$/.exec(worldText);
    if (id && name) hits.push({ lodestoneId: id, name, world: m?.[1] ?? worldText, dataCenter: m?.[2] ?? "" });
  });
  return hits;
}

/** Equipment slots by the number the Lodestone uses in its tooltip URLs (5 was the waist). */
export const GEAR_SLOTS: Record<number, string> = {
  0: "Main hand",
  1: "Off hand",
  2: "Head",
  3: "Body",
  4: "Hands",
  6: "Legs",
  7: "Feet",
  8: "Earrings",
  9: "Necklace",
  10: "Bracelets",
  11: "Ring",
  12: "Ring",
  13: "Soul crystal"
};

export interface CharacterPage {
  name: string;
  world: string;
  dataCenter: string;
  level?: number;
  /** Slot numbers that have something equipped. */
  slots: number[];
}

/** A Materia melded into an Item, such as Heavens' Eye Materia XII: Direct Hit Rate +54. */
export interface Materia {
  name: string;
  /** The stat it raises, such as "Direct Hit Rate"; missing when the tooltip has no stat line. */
  stat?: string;
  /** How much it raises the stat; missing when the stat line has no "+N". */
  value?: number;
}

export interface GearPiece {
  name: string;
  category: string;
  itemLevel?: number;
  /** The Item it is glamoured to look like, if any. */
  glamour?: string;
  dyes: string[];
  materia: Materia[];
}

export interface EquippedGear extends CharacterPage {
  lodestoneId: string;
  /** The job the soul crystal names, else the class from the weapon ("Marauder"). */
  job?: string;
  averageItemLevel?: number;
  gear: (GearPiece & { slot: number; slotName: string })[];
}

/** Gear with the time its Source says it is from: when we read the Lodestone, or when Tomestone last updated it. */
export interface DatedGear {
  gear: EquippedGear;
  /** Missing when the Source doesn't say. */
  asOf?: Date;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

export function parseCharacterPage(html: string): CharacterPage {
  const $ = cheerio.load(html);
  const name = clean($(".frame__chara__name").first().text());
  if (!name) throw new Error("The Lodestone page has no Character on it; the page layout may have changed.");
  const worldText = clean($(".frame__chara__world").first().text()); // "Omega [Chaos]"
  const m = /^(.+?)\s*\[(.+)\]$/.exec(worldText);
  const level = /(\d+)/.exec($(".character__class__data p").first().text())?.[1];
  const slots = new Set<number>();
  $(".character__view [data-lazy_load_url]").each((_, el) => {
    const n = /\/equipment\/tooltip\/(\d+)/.exec($(el).attr("data-lazy_load_url") ?? "")?.[1];
    if (n !== undefined) slots.add(Number(n));
  });
  return {
    name,
    world: m?.[1] ?? worldText,
    dataCenter: m?.[2] ?? "",
    ...(level ? { level: Number(level) } : {}),
    slots: [...slots].sort((a, b) => a - b)
  };
}

export function parseGearTooltip(html: string): GearPiece {
  const $ = cheerio.load(html);
  const name = clean($(".db-tooltip__item__name").first().text());
  if (!name) throw new Error("A Lodestone gear tooltip has no item name; the page layout may have changed.");
  const level = /(\d+)/.exec($(".db-tooltip__item__level").first().text())?.[1];
  const glamour = clean($(".db-tooltip__item__mirage p").first().text());
  const dyes = $(".stain")
    .map((_, el) => clean($(el).text()).replace(/^Dye \d+:\s*/, ""))
    .get()
    .filter((d) => d && d !== "Undyed");
  const materia = $(".db-tooltip__materia__txt")
    .map((_, el): Materia | undefined => {
      const name = clean($(el).clone().children("span").remove().end().text());
      if (!name) return undefined;
      const statLine = clean($(el).find(".db-tooltip__materia__txt--base").first().text()); // "Direct Hit Rate +54"
      if (!statLine) return { name };
      const m = /^(.+?)\s*\+(\d+)$/.exec(statLine);
      return m ? { name, stat: m[1]!, value: Number(m[2]) } : { name, stat: statLine };
    })
    .get()
    .filter((x): x is Materia => x !== undefined);
  return {
    name,
    category: clean($(".db-tooltip__item__category").first().text()),
    ...(level ? { itemLevel: Number(level) } : {}),
    ...(glamour ? { glamour } : {}),
    dyes,
    materia
  };
}

/**
 * The game's average item level: the 12 gear slots (soul crystal excluded), with a two-handed
 * weapon counted twice when nothing is in the off hand.
 */
export function averageItemLevel(gear: { slot: number; itemLevel?: number }[]): number | undefined {
  const bySlot = new Map(gear.filter((g) => g.slot !== 13).map((g) => [g.slot, g.itemLevel ?? 0]));
  const main = bySlot.get(0);
  if (main === undefined) return undefined;
  let sum = [...bySlot.values()].reduce((a, b) => a + b, 0);
  if (!bySlot.has(1)) sum += main;
  return Math.floor(sum / 12);
}

/** "Soul of the Warrior" names the job; without a soul crystal, "Marauder's Arm" names the class. */
export function jobOf(gear: { slot: number; name: string; category: string }[]): string | undefined {
  const soul = gear.find((g) => g.slot === 13);
  const fromSoul = soul && /^Soul of (?:the )?(.+)$/.exec(soul.name)?.[1];
  if (fromSoul) return fromSoul;
  const weapon = gear.find((g) => g.slot === 0);
  return weapon ? /^(.+?)'s (?:Arm|Primary Tool|Grimoire)/.exec(weapon.category)?.[1] : undefined;
}

export class Lodestone {
  constructor(private readonly userAgent: string) {}

  /** world may be a World ("Phoenix"), a Data Center ("Light") or empty for all. */
  async findCharacter(name: string, world: string | undefined, signal?: AbortSignal): Promise<CharacterHit[]> {
    const url = new URL(`${BASE}/character/`);
    url.searchParams.set("q", name);
    if (world) url.searchParams.set("worldname", world);
    const html = await fetchSource<string>(url, { source: SOURCE, ttlMs: 12 * HOUR, userAgent: this.userAgent, signal, as: "text" });
    let hits = parseSearch(html);
    // The Lodestone wants "_dc_Light" for Data Centers; filter instead so callers can pass either.
    if (world) {
      const w = world.toLowerCase();
      const filtered = hits.filter((h) => h.world.toLowerCase() === w || h.dataCenter.toLowerCase() === w);
      if (filtered.length || hits.length) hits = filtered;
    }
    return hits;
  }

  /**
   * A Character's equipped gear: the character page lists which slots are filled, and each slot's
   * details come from its own tooltip page, fetched a few at a time to stay polite. Dated by when
   * we read the character page: the Lodestone itself doesn't say when it last updated.
   */
  async equippedGear(lodestoneId: string, signal?: AbortSignal): Promise<DatedGear> {
    const { body: page, fetchedAt } = await fetchSourceDated<string>(`${BASE}/character/${lodestoneId}/`, {
      source: SOURCE,
      ttlMs: HOUR,
      userAgent: this.userAgent,
      signal,
      as: "text",
      describeError: (status) => (status === 404 ? `The Lodestone has no Character with ID ${lodestoneId}. Find the right one with ffxiv_character_find.` : undefined)
    });
    const character = parseCharacterPage(page);
    const gear: EquippedGear["gear"] = [];
    for (let i = 0; i < character.slots.length; i += 4) {
      const batch = character.slots.slice(i, i + 4);
      const pieces = await Promise.all(
        batch.map(async (slot) => {
          const html = await fetchSource<string>(`${BASE}/character/${lodestoneId}/equipment/tooltip/${slot}`, {
            source: SOURCE,
            ttlMs: HOUR,
            userAgent: this.userAgent,
            signal,
            as: "text"
          });
          return { slot, slotName: GEAR_SLOTS[slot] ?? `Slot ${slot}`, ...parseGearTooltip(html) };
        })
      );
      gear.push(...pieces);
    }
    const job = jobOf(gear);
    const average = averageItemLevel(gear);
    return {
      gear: { lodestoneId, ...character, ...(job ? { job } : {}), ...(average !== undefined ? { averageItemLevel: average } : {}), gear },
      asOf: fetchedAt
    };
  }
}
