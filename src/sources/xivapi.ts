/** XIVAPI v2 (https://v2.xivapi.com/api): the game's client data. Public, no auth. */
import type { Language } from "../config.js";
import { fetchSource, HOUR } from "../http.js";

const BASE = "https://v2.xivapi.com/api";
const SOURCE = "XIVAPI";

export interface SheetRow {
  row_id: number;
  sheet?: string;
  score?: number;
  fields: Record<string, unknown>;
}

export interface SearchPage {
  results: SheetRow[];
  next?: string;
}

const describeError = (status: number, body: unknown): string | undefined => {
  const message = (body as { message?: string } | undefined)?.message;
  if (status === 400) return `XIVAPI rejected the request: ${message ?? "bad request"}. Check sheet names (case-sensitive, e.g. "Item"), field names and the query syntax.`;
  if (status === 404) return `XIVAPI: ${message ?? "not found"}. Sheet names are case-sensitive, e.g. "Item", "Action", "Quest".`;
  return undefined;
};

export interface Ingredient {
  itemId: number;
  name: string;
  amount: number;
}

export interface Recipe {
  recipeId: number;
  item: { id: number; name: string };
  job: string;
  level?: number;
  stars?: number;
  yield: number;
  canHq?: boolean;
  expert?: boolean;
  /** The master recipe book it needs, if any. */
  masterBook?: string;
  ingredients: Ingredient[];
}

export const RECIPE_FIELDS = [
  "ItemResult.Name",
  "AmountResult",
  "CraftType.Name",
  "RecipeLevelTable.ClassJobLevel",
  "RecipeLevelTable.Stars",
  "CanHq",
  "IsExpert",
  "SecretRecipeBook.Name",
  "Ingredient[].Name",
  "AmountIngredient"
];

type Link = { row_id?: number; value?: number; fields?: Record<string, unknown> };
const linkName = (l: unknown) => String((l as Link | undefined)?.fields?.Name ?? "");

/** Turns a Recipe row fetched with RECIPE_FIELDS into a Recipe; empty ingredient slots are dropped. */
export function shapeRecipe(row: SheetRow): Recipe {
  const f = row.fields;
  const result = f.ItemResult as Link | undefined;
  const level = (f.RecipeLevelTable as Link | undefined)?.fields;
  const amounts = (f.AmountIngredient as number[] | undefined) ?? [];
  const ingredients = ((f.Ingredient as Link[] | undefined) ?? [])
    .map((ing, i) => ({ itemId: ing.row_id ?? 0, name: linkName(ing), amount: amounts[i] ?? 0 }))
    .filter((ing) => ing.itemId > 0 && ing.amount > 0);
  const book = linkName(f.SecretRecipeBook);
  const stars = Number(level?.Stars ?? 0);
  return {
    recipeId: row.row_id,
    item: { id: result?.row_id ?? 0, name: linkName(result) },
    job: linkName(f.CraftType),
    ...(level?.ClassJobLevel !== undefined ? { level: Number(level.ClassJobLevel) } : {}),
    ...(stars ? { stars } : {}),
    yield: Number(f.AmountResult ?? 1),
    ...(f.CanHq !== undefined ? { canHq: Boolean(f.CanHq) } : {}),
    ...(f.IsExpert ? { expert: true } : {}),
    ...(book ? { masterBook: book } : {}),
    ingredients
  };
}

export class Xivapi {
  constructor(private readonly userAgent: string) {}

  async search(
    params: { sheets: string[]; query: string; fields?: string[]; limit: number; cursor?: string; language: Language },
    signal?: AbortSignal
  ): Promise<SearchPage> {
    const url = new URL(`${BASE}/search`);
    if (params.cursor) {
      url.searchParams.set("cursor", params.cursor);
    } else {
      url.searchParams.set("sheets", params.sheets.join(","));
      url.searchParams.set("query", params.query);
    }
    if (params.fields?.length) url.searchParams.set("fields", params.fields.join(","));
    url.searchParams.set("limit", String(params.limit));
    url.searchParams.set("language", params.language);
    return fetchSource<SearchPage>(url, { source: SOURCE, ttlMs: 6 * HOUR, userAgent: this.userAgent, signal, describeError });
  }

  async row(
    params: { sheet: string; row: number; fields?: string[]; language: Language },
    signal?: AbortSignal
  ): Promise<SheetRow> {
    const url = new URL(`${BASE}/sheet/${encodeURIComponent(params.sheet)}/${params.row}`);
    if (params.fields?.length) url.searchParams.set("fields", params.fields.join(","));
    url.searchParams.set("language", params.language);
    return fetchSource<SheetRow>(url, { source: SOURCE, ttlMs: 24 * HOUR, userAgent: this.userAgent, signal, describeError });
  }

  /** Every Recipe that makes the Item: an Item can have one per crafting job. */
  async recipesFor(itemId: number, language: Language, signal?: AbortSignal): Promise<Recipe[]> {
    const page = await this.search({ sheets: ["Recipe"], query: `ItemResult=${itemId}`, fields: RECIPE_FIELDS, limit: 20, language }, signal);
    return page.results.map(shapeRecipe);
  }

  /** Resolve an Item name to its ID: an exact name match first, then the best partial match. */
  async findItem(name: string, language: Language, signal?: AbortSignal): Promise<{ id: number; name: string } | undefined> {
    const quoted = JSON.stringify(name);
    for (const query of [`Name=${quoted}`, `Name~${quoted}`]) {
      const page = await this.search({ sheets: ["Item"], query, fields: ["Name"], limit: 1, language }, signal);
      const hit = page.results[0];
      if (hit) return { id: hit.row_id, name: String(hit.fields.Name ?? name) };
    }
    return undefined;
  }
}
