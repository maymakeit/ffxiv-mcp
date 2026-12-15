import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { COLLECTION_NAMES } from "../sources/ffxivcollect.js";
import { collectibleLine } from "./character.js";
import { formatInput, json, languageInput, moreHint, paginate, registerFfxivTool, text, type Deps } from "./shared.js";

export function registerCollectionTools(server: McpServer, deps: Deps): void {
  registerFfxivTool(
    server,
    deps,
    "ffxiv_collection_search",
    {
      title: "Search a Collection",
      description: `Search one FFXIV Collect Collection (mounts, minions, achievements, orchestrion rolls…) by name, patch or other filters. Returns each entry's ID, patch, how rare it is and how to obtain it.

Use ffxiv_collection_get_collectible for the full details of one entry. For a Character's progress use the ffxiv_character_* tools instead.
Examples:
  - "Mounts with 'chocobo' in the name" -> collection="mounts", name_contains="chocobo"
  - "Minions added in patch 7.x" -> collection="minions", patch_from="7.0"`,
      inputSchema: z.strictObject({
        collection: z.enum(COLLECTION_NAMES).describe("Which Collection"),
        name_contains: z.string().min(1).max(60).optional().describe("Text the name must contain"),
        patch_from: z.string().regex(/^\d+(\.\d+)?$/).optional().describe("Only entries added in this patch or later, e.g. '7.0'"),
        patch_to: z.string().regex(/^\d+(\.\d+)?$/).optional().describe("Only entries added in this patch or earlier, e.g. '6.58'"),
        filters: z
          .record(z.string().regex(/^[a-z_]+$/), z.string().max(100))
          .optional()
          .describe("Advanced: raw FFXIV Collect (Ransack) filters, e.g. {\"description_en_cont\": \"Eureka\", \"id_in\": \"1..5\"}"),
        limit: z.number().int().min(1).max(100).default(25).describe("Maximum entries to return"),
        offset: z.number().int().min(0).default(0).describe("Entries to skip, for pagination"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ collection, name_contains, patch_from, patch_to, filters, limit, offset, language, response_format }, ctx) => {
      const lang = language ?? deps.config.defaultLanguage;
      const f: Record<string, string> = { ...filters };
      if (name_contains) f[`name_${lang}_cont`] = name_contains;
      if (patch_from) f.patch_gteq = patch_from;
      if (patch_to) f.patch_lteq = patch_to;
      f.limit = String(offset + limit + 1); // one extra tells us whether there is another page
      const results = await deps.collect.search(collection, f, lang, ctx.mcpReq.signal);
      return paginate(results, offset, limit, response_format, (page, meta) => {
        if (!meta.total) return `No ${collection} match those filters. Try a shorter name or fewer filters.`;
        return [`# ${collection} search`, `Showing ${page.length}${meta.nextOffset !== undefined ? "+" : ""} matches.`, "", ...page.map(collectibleLine)].join("\n") + moreHint(meta);
      }, collection);
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_collection_get_collectible",
    {
      title: "Get one collectible",
      description: `Get everything FFXIV Collect knows about one entry in a Collection: description, patch, rarity, every way to obtain it, and the related Item ID.

Find the ID with ffxiv_collection_search first. Example: "How do I get the Company Chocobo?" -> collection="mounts", id=1`,
      inputSchema: z.strictObject({
        collection: z.enum(COLLECTION_NAMES).describe("Which Collection"),
        id: z.number().int().min(1).describe("FFXIV Collect ID of the entry"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ collection, id, language, response_format }, ctx) => {
      const c = await deps.collect.get(collection, id, language ?? deps.config.defaultLanguage, ctx.mcpReq.signal);
      if (response_format === "json") return json(c);
      const lines = [`# ${c.name} (${collection} #${c.id})`];
      if (c.description) lines.push("", String(c.description));
      const facts: string[] = [];
      if (c.patch) facts.push(`Patch: ${c.patch}`);
      if (c.owned) facts.push(`Owned by: ${c.owned} of tracked players`);
      if (c.item_id) facts.push(`Item ID: ${c.item_id}${c.tradeable ? " (tradeable — try ffxiv_market_get_prices)" : ""}`);
      if (facts.length) lines.push("", ...facts.map((f) => `- ${f}`));
      if (c.sources?.length) lines.push("", "## How to obtain", ...c.sources.map((s) => `- ${s.type}: ${s.text}`));
      if (c.enhanced_description) lines.push("", `> ${String(c.enhanced_description)}`);
      return text(lines.join("\n"));
    }
  );
}
