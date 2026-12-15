/**
 * The Lodestone (Square Enix's official site). It has no API, so this scrapes the character
 * search page. Kept deliberately small: if Square Enix changes the HTML, only parseSearch breaks.
 */
import * as cheerio from "cheerio";
import { fetchSource, HOUR } from "../http.js";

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
}
