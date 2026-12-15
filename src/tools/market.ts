import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Language } from "../config.js";
import { formatInput, json, languageInput, registerFfxivTool, text, type Deps } from "./shared.js";

const itemsInput = z
  .array(z.union([z.number().int().min(1), z.string().min(2).max(80)]))
  .min(1)
  .max(20)
  .describe("Items by ID (5333) or by name ('Grade 8 Tincture of Strength'). Names are matched against game data.");
const scopeInput = z.string().min(2).max(30).describe("Where to look: a World ('Phoenix'), Data Center ('Light') or Region ('Europe', 'North-America', 'Japan', 'Oceania')");

const gil = (n: number | undefined) => (n ? `${Math.round(n).toLocaleString("en-US")} gil` : "—");
const ago = (ms: number) => {
  const mins = Math.round((Date.now() - ms) / 60_000);
  return mins < 60 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
};

/** Turns names into Item IDs; unknown names are reported instead of failing the whole call. */
async function resolveItems(deps: Deps, items: (number | string)[], language: Language, signal: AbortSignal) {
  const ids: number[] = [];
  const names = new Map<number, string>();
  const unknown: string[] = [];
  for (const item of items) {
    if (typeof item === "number" || /^\d+$/.test(item)) {
      const id = Number(item);
      ids.push(id);
      const row = await deps.xivapi.row({ sheet: "Item", row: id, fields: ["Name"], language }, signal).catch(() => undefined);
      if (row?.fields.Name) names.set(id, String(row.fields.Name));
      continue;
    }
    const hit = await deps.xivapi.findItem(item, language, signal);
    if (hit) {
      ids.push(hit.id);
      names.set(hit.id, hit.name);
    } else unknown.push(item);
  }
  if (!ids.length) throw new Error(`No items found for ${unknown.map((u) => `'${u}'`).join(", ")}. Check the spelling, or look them up with ffxiv_data_search.`);
  return { ids: [...new Set(ids)], names, unknown };
}

export function registerMarketTools(server: McpServer, deps: Deps): void {
  registerFfxivTool(
    server,
    deps,
    "ffxiv_market_get_prices",
    {
      title: "Get market board prices",
      description: `Get current market board prices for items from Universalis: cheapest listings, average prices, sale speed and when the data was last updated.

Accepts item names or IDs (up to 20). Use ffxiv_market_get_history for past sales and price trends.
Examples:
  - "How much is a Grade 8 Tincture of Strength on Light?" -> items=["Grade 8 Tincture of Strength"], scope="Light"
  - "Cheapest HQ listing of item 5333 on Phoenix" -> items=[5333], scope="Phoenix", hq_only=true`,
      inputSchema: z.strictObject({
        items: itemsInput,
        scope: scopeInput,
        listings: z.number().int().min(1).max(20).default(5).describe("Cheapest listings to show per item"),
        hq_only: z.boolean().default(false).describe("Only high-quality listings"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ items, scope, listings, hq_only, language, response_format }, ctx) => {
      const lang = language ?? deps.config.defaultLanguage;
      const { ids, names, unknown } = await resolveItems(deps, items, lang, ctx.mcpReq.signal);
      const data = await deps.universalis.current(scope, ids, listings, hq_only, ctx.mcpReq.signal);
      if (response_format === "json") return json({ scope, items: data, unknown_items: unknown });
      const blocks = data.map((d) => {
        const title = names.get(d.itemID) ?? `Item ${d.itemID}`;
        const rows = d.listings.slice(0, listings).map(
          (l) => `| ${gil(l.pricePerUnit)} | ${l.quantity} | ${l.hq ? "HQ" : "NQ"} | ${l.worldName ?? d.worldName ?? scope} | ${l.retainerName ?? ""} |`
        );
        return [
          `## ${title} (id ${d.itemID}) — ${d.worldName ?? d.dcName ?? d.regionName ?? scope}`,
          `Cheapest: NQ ${gil(d.minPriceNQ)}, HQ ${gil(d.minPriceHQ)} · Avg sold: NQ ${gil(d.averagePriceNQ)}, HQ ${gil(d.averagePriceHQ)} · ~${d.regularSaleVelocity.toFixed(1)} sales/day · updated ${ago(d.lastUploadTime)}`,
          rows.length ? ["", "| Price each | Qty | Quality | World | Retainer |", "|---|---|---|---|---|", ...rows].join("\n") : "No listings right now."
        ].join("\n");
      });
      if (unknown.length) blocks.push(`Not found: ${unknown.join(", ")}.`);
      return text([`# Market prices — ${scope}`, ...blocks].join("\n\n"));
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_market_get_history",
    {
      title: "Get market sale history",
      description: `Get recent market board sales for items from Universalis, with a summary of price range and sale speed, to judge whether a price is fair or an item sells well.

Accepts item names or IDs (up to 20). Use ffxiv_market_get_prices for what is listed right now.
Example: "Does Rainbow Drip sell well on Phoenix?" -> items=["Rainbow Drip"], scope="Phoenix"`,
      inputSchema: z.strictObject({
        items: itemsInput,
        scope: scopeInput,
        days: z.number().int().min(1).max(30).default(7).describe("How many days back to look"),
        sales: z.number().int().min(1).max(100).default(20).describe("Most recent sales to list per item"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ items, scope, days, sales, language, response_format }, ctx) => {
      const lang = language ?? deps.config.defaultLanguage;
      const { ids, names, unknown } = await resolveItems(deps, items, lang, ctx.mcpReq.signal);
      const data = await deps.universalis.history(scope, ids, sales, days, ctx.mcpReq.signal);
      if (response_format === "json") return json({ scope, days, items: data, unknown_items: unknown });
      const blocks = data.map((d) => {
        const title = names.get(d.itemID) ?? `Item ${d.itemID}`;
        const prices = d.entries.map((e) => e.pricePerUnit).sort((a, b) => a - b);
        const median = prices.length ? prices[Math.floor(prices.length / 2)] : undefined;
        const rows = d.entries.map((e) => `| ${gil(e.pricePerUnit)} | ${e.quantity} | ${e.hq ? "HQ" : "NQ"} | ${e.worldName ?? d.worldName ?? scope} | ${ago(e.timestamp * 1000)} |`);
        return [
          `## ${title} (id ${d.itemID})`,
          prices.length
            ? `Last ${days} days: ${prices.length} sales shown, ${gil(prices[0])} – ${gil(prices.at(-1))}, median ${gil(median)} · ~${d.regularSaleVelocity.toFixed(1)} sales/day`
            : `No sales in the last ${days} days.`,
          rows.length ? ["", "| Price each | Qty | Quality | World | When |", "|---|---|---|---|---|", ...rows].join("\n") : ""
        ].join("\n");
      });
      if (unknown.length) blocks.push(`Not found: ${unknown.join(", ")}.`);
      return text([`# Sale history — ${scope}`, ...blocks].join("\n\n"));
    }
  );
}
