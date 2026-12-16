import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Ingredient, Recipe } from "../sources/xivapi.js";
import { formatInput, json, languageInput, registerFfxivTool, text, type Deps } from "./shared.js";

export interface PricedRecipe extends Recipe {
  ingredients: (Ingredient & { unitPrice?: number; cost?: number })[];
  /** Cost of one craft from the ingredients that have a price. */
  total?: number;
  /** total divided by the yield. */
  totalPerItem?: number;
  /** Ingredients with no market price, left out of the total. */
  unpriced?: string[];
}

const gil = (n: number) => `${Math.round(n).toLocaleString("en-US")} gil`;
const stars = (n?: number) => (n ? ` ${"★".repeat(n)}` : "");

/** The cheapest listing in gil, NQ or HQ; Universalis uses 0 for "no listing". */
export function cheapestPrice(d: { minPriceNQ: number; minPriceHQ: number }): number | undefined {
  const prices = [d.minPriceNQ, d.minPriceHQ].filter((p) => p > 0);
  return prices.length ? Math.min(...prices) : undefined;
}

export function priceRecipe(recipe: Recipe, prices: Map<number, number | undefined>): PricedRecipe {
  const ingredients: PricedRecipe["ingredients"] = recipe.ingredients.map((ing) => {
    const unitPrice = prices.get(ing.itemId);
    return unitPrice === undefined ? { ...ing } : { ...ing, unitPrice, cost: unitPrice * ing.amount };
  });
  const total = ingredients.reduce((sum, ing) => sum + (ing.cost ?? 0), 0);
  return {
    ...recipe,
    ingredients,
    total,
    totalPerItem: Math.round(total / (recipe.yield || 1)),
    unpriced: ingredients.filter((ing) => ing.unitPrice === undefined).map((ing) => ing.name)
  };
}

export function recipeMarkdown(recipes: PricedRecipe[], scope?: string): string {
  const blocks = recipes.map((r) => {
    const facts = [
      `${r.job}${r.level !== undefined ? ` Lv. ${r.level}` : ""}${stars(r.stars)}`,
      `makes ${r.yield}`,
      r.canHq ? "can be HQ" : "",
      r.expert ? "expert recipe" : "",
      r.masterBook ? `needs ${r.masterBook}` : ""
    ].filter(Boolean);
    const priced = r.total !== undefined;
    const head = priced ? "| Ingredient | Amount | Cheapest each | Cost |\n|---|---|---|---|" : "| Ingredient | Amount |\n|---|---|";
    const rows = r.ingredients.map((i) =>
      priced
        ? `| ${i.name} (id ${i.itemId}) | ${i.amount} | ${i.unitPrice !== undefined ? gil(i.unitPrice) : "—"} | ${i.cost !== undefined ? gil(i.cost) : "—"} |`
        : `| ${i.name} (id ${i.itemId}) | ${i.amount} |`
    );
    const lines = [`## ${r.item.name} — ${r.job} (recipe ${r.recipeId})`, facts.join(" · "), "", head, ...rows];
    if (priced) {
      lines.push("", `Total on ${scope}: ${gil(r.total ?? 0)} per craft${r.yield > 1 ? `, ${gil(r.totalPerItem ?? 0)} per item` : ""}.`);
      if (r.unpriced?.length) lines.push(`No price on ${scope} for ${r.unpriced.join(", ")}: not counted in the total (untradable, or nobody is selling it).`);
    }
    return lines.join("\n");
  });
  return blocks.join("\n\n");
}

export function registerRecipeTools(server: McpServer, deps: Deps): void {
  registerFfxivTool(
    server,
    deps,
    "ffxiv_data_get_recipes",
    {
      title: "Get crafting recipes",
      description: `Get how to craft an Item from the game data (XIVAPI): each recipe's crafting job, recipe level and stars, how many it makes, the master recipe book it needs, and every ingredient with its amount. An Item can have one recipe per job.

Give scope (a World, Data Center or Region) to add the cheapest market board price of each ingredient and the total cost from Universalis; without it, no prices are looked up.
Examples:
  - "How do I craft Grade 8 Tincture of Strength?" -> item="Grade 8 Tincture of Strength"
  - "What does it cost to craft item 5333 on Light?" -> item=5333, scope="Light"`,
      inputSchema: z.strictObject({
        item: z.union([z.number().int().min(1), z.string().min(2).max(80)]).describe("The Item to craft, by ID (5333) or name ('Hempen Yarn')"),
        scope: z
          .string()
          .min(2)
          .max(30)
          .optional()
          .describe("Optional World ('Phoenix'), Data Center ('Light') or Region ('Europe') to price the ingredients on"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ item, scope, language, response_format }, ctx) => {
      const lang = language ?? deps.config.defaultLanguage;
      const signal = ctx.mcpReq.signal;
      let target: { id: number; name: string } | undefined;
      if (typeof item === "number" || /^\d+$/.test(item)) {
        const row = await deps.xivapi.row({ sheet: "Item", row: Number(item), fields: ["Name"], language: lang }, signal);
        target = { id: Number(item), name: String(row.fields.Name ?? `Item ${item}`) };
      } else {
        target = await deps.xivapi.findItem(item, lang, signal);
        if (!target) throw new Error(`No Item named '${item}'. Check the spelling, or look it up with ffxiv_data_search.`);
      }

      const recipes = await deps.xivapi.recipesFor(target.id, lang, signal);
      if (!recipes.length) {
        const message = `${target.name} (id ${target.id}) is not craftable: no recipe makes it. It may come from gathering, a vendor, a duty or the market board.`;
        return response_format === "json" ? json({ item: target, craftable: false, recipes: [] }) : text(message);
      }

      let shaped: PricedRecipe[] = recipes;
      if (scope) {
        const ids = [...new Set(recipes.flatMap((r) => r.ingredients.map((i) => i.itemId)))];
        const market = await deps.universalis.current(scope, ids, 1, false, signal);
        const prices = new Map(market.map((d) => [d.itemID, cheapestPrice(d)]));
        shaped = recipes.map((r) => priceRecipe(r, prices));
      }
      if (response_format === "json") return json({ item: target, craftable: true, ...(scope ? { scope } : {}), recipes: shaped });
      return text(`# How to craft ${target.name}\n\n${recipeMarkdown(shaped, scope)}`);
    }
  );
}
