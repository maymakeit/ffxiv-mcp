/** FFXIV Collect (https://ffxivcollect.com/api). Public, no auth, non-commercial use only. */
import type { Language } from "../config.js";
import { fetchSource, HOUR, MINUTE } from "../http.js";

const BASE = "https://ffxivcollect.com/api";
const SOURCE = "FFXIV Collect";

/** Collections, by the name the model uses, mapped to the API's path for browsing and for a Character. */
export const COLLECTIONS = {
  achievements: { browse: "achievements", character: "achievements" },
  titles: { browse: "titles", character: "titles" },
  mounts: { browse: "mounts", character: "mounts" },
  minions: { browse: "minions", character: "minions" },
  orchestrions: { browse: "orchestrions", character: "orchestrions" },
  spells: { browse: "spells", character: "spells" },
  emotes: { browse: "emotes", character: "emotes" },
  bardings: { browse: "bardings", character: "bardings" },
  hairstyles: { browse: "hairstyles", character: "hairstyles" },
  armoires: { browse: "armoires", character: "armoires" },
  outfits: { browse: "outfits", character: "outfits" },
  fashions: { browse: "fashions", character: "fashions" },
  facewear: { browse: "facewear", character: "facewear" },
  frames: { browse: "frames", character: "frames" },
  field_records: { browse: "field_records", character: "field_records" },
  survey_records: { browse: "survey_records", character: "survey_records" },
  occult_records: { browse: "occult_records", character: "occult_records" },
  triad_cards: { browse: "triad/cards", character: "cards" },
  triad_npcs: { browse: "triad/npcs", character: "npcs" },
  relics: { browse: "relics", character: "relics" },
  leves: { browse: "leves", character: "leves" }
} as const;

export type CollectionName = keyof typeof COLLECTIONS;
export const COLLECTION_NAMES = Object.keys(COLLECTIONS) as [CollectionName, ...CollectionName[]];

/** Fields common to every Collectible; the rest vary by Collection and are passed through. */
export interface Collectible {
  id: number;
  name: string;
  description?: string;
  patch?: string;
  owned?: string;
  sources?: { type: string; text: string }[];
  [key: string]: unknown;
}

export interface CharacterSummary {
  id: number;
  name: string;
  server: string;
  data_center: string;
  last_parsed: string;
  verified: boolean;
  [collection: string]: unknown;
}

function describeError(what: string) {
  return (status: number, body: unknown): string | undefined => {
    const message = (body as { error?: string } | undefined)?.error;
    if (status === 404)
      return `${SOURCE} has no ${what}. If this is a Character, it may never have been added: open https://ffxivcollect.com and search for it once, or check the Lodestone ID with ffxiv_character_find.`;
    if (status === 403)
      return `${SOURCE}: ${message ?? "forbidden"}. The Character keeps this Collection private on the Lodestone or on FFXIV Collect.`;
    return undefined;
  };
}

export class FfxivCollect {
  constructor(private readonly userAgent: string) {}

  /** filters are Ransack predicates, e.g. { name_en_cont: "chocobo", patch_gteq: "7.0" }. */
  async search(
    collection: CollectionName,
    filters: Record<string, string>,
    language: Language,
    signal?: AbortSignal
  ): Promise<Collectible[]> {
    const url = new URL(`${BASE}/${COLLECTIONS[collection].browse}`);
    for (const [k, v] of Object.entries(filters)) url.searchParams.set(k, v);
    url.searchParams.set("language", language);
    const data = await fetchSource<{ results: Collectible[] }>(url, {
      source: SOURCE,
      ttlMs: 6 * HOUR,
      userAgent: this.userAgent,
      signal,
      describeError: describeError(`such ${collection}`)
    });
    return data.results;
  }

  async get(collection: CollectionName, id: number, language: Language, signal?: AbortSignal): Promise<Collectible> {
    const url = new URL(`${BASE}/${COLLECTIONS[collection].browse}/${id}`);
    url.searchParams.set("language", language);
    return fetchSource<Collectible>(url, {
      source: SOURCE,
      ttlMs: 6 * HOUR,
      userAgent: this.userAgent,
      signal,
      describeError: describeError(`entry ${id} in ${collection}`)
    });
  }

  async character(lodestoneId: string, signal?: AbortSignal): Promise<CharacterSummary> {
    return fetchSource<CharacterSummary>(`${BASE}/characters/${lodestoneId}`, {
      source: SOURCE,
      ttlMs: 10 * MINUTE,
      userAgent: this.userAgent,
      signal,
      describeError: describeError(`Character with Lodestone ID ${lodestoneId}`)
    });
  }

  async characterCollectibles(
    lodestoneId: string,
    collection: CollectionName,
    status: "owned" | "missing",
    language: Language,
    signal?: AbortSignal
  ): Promise<Collectible[]> {
    const url = new URL(`${BASE}/characters/${lodestoneId}/${COLLECTIONS[collection].character}/${status}`);
    url.searchParams.set("language", language);
    return fetchSource<Collectible[]>(url, {
      source: SOURCE,
      ttlMs: 10 * MINUTE,
      userAgent: this.userAgent,
      signal,
      describeError: describeError(`${collection} data for Lodestone ID ${lodestoneId}`)
    });
  }
}
