import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { SheetRow } from "../sources/xivapi.js";
import { CHARACTER_LIMIT, formatInput, json, languageInput, registerFfxivTool, text, type Deps } from "./shared.js";

const sheetName = z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/, "sheet names look like 'Item' or 'ClassJob'");
const fieldsInput = z
  .array(z.string().regex(/^[A-Za-z0-9_.@()\[\]]+$/))
  .max(30)
  .optional()
  .describe("Fields to return, e.g. ['Name', 'LevelItem', 'ClassJobCategory.Name']. Dot paths follow links to other sheets. Omit for the defaults.");

function short(value: unknown): string {
  const s = typeof value === "object" ? JSON.stringify(value) : String(value);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

function rowBlock(r: SheetRow): string {
  const name = r.fields.Name ?? r.fields.Singular ?? r.fields.Text;
  const head = `## ${r.sheet ? `${r.sheet} ` : ""}#${r.row_id}${name ? ` — ${String(name)}` : ""}`;
  const fields = Object.entries(r.fields)
    .filter(([k]) => k !== "Name")
    .map(([k, v]) => `- ${k}: ${short(v)}`);
  return [head, ...fields].join("\n");
}

export function registerDataTools(server: McpServer, deps: Deps): void {
  registerFfxivTool(
    server,
    deps,
    "ffxiv_data_search",
    {
      title: "Search game data",
      description: `Search the game's own data (items, actions, quests, recipes, NPCs, places…) through XIVAPI. Each sheet is a table, e.g. Item, Action, Quest, Recipe, ClassJob, ENpcResident, PlaceName, Mount, Companion.

Query syntax: Name="Rainbow Drip" (exact), Name~"rainbow" (contains), LevelItem>=700, ClassJob.Abbreviation="PCT". Prefix + for must-match and - for must-not, e.g. +Name~"potion" +LevelItem>=90. Combine sheets with a comma.
Paginated by cursor: pass the returned next_cursor to get the next page.
Examples:
  - "Find the item Rainbow Drip" -> sheets=["Item"], query='Name="Rainbow Drip"'
  - "Pictomancer actions" -> sheets=["Action"], query='+ClassJob.Abbreviation="PCT"', fields=["Name","ClassJobLevel"]`,
      inputSchema: z.strictObject({
        sheets: z.array(sheetName).min(1).max(5).describe("Sheets to search, e.g. ['Item']"),
        query: z.string().min(1).max(500).describe("XIVAPI query, e.g. Name~\"potion\""),
        fields: fieldsInput,
        limit: z.number().int().min(1).max(100).default(20).describe("Maximum rows to return"),
        cursor: z.string().max(100).optional().describe("next_cursor from a previous call, for the next page"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ sheets, query, fields, limit, cursor, language, response_format }, ctx) => {
      const page = await deps.xivapi.search(
        { sheets, query, fields: fields ?? ["Name"], limit, cursor, language: language ?? deps.config.defaultLanguage },
        ctx.mcpReq.signal
      );
      const data = { count: page.results.length, results: page.results, ...(page.next && page.results.length === limit ? { next_cursor: page.next } : {}) };
      if (response_format === "json") return json(data);
      if (!page.results.length) return text(`Nothing in ${sheets.join(", ")} matches ${query}. Try ~ instead of = for a partial match.`);
      let out = [`# ${sheets.join(", ")}: ${query}`, "", ...page.results.map(rowBlock)].join("\n\n");
      if (out.length > CHARACTER_LIMIT) out = `${out.slice(0, CHARACTER_LIMIT)}\n\n(Cut short: ask for fewer fields or a smaller limit.)`;
      if (data.next_cursor) out += `\n\nMore results: call again with cursor="${data.next_cursor}".`;
      return text(out);
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_data_get_row",
    {
      title: "Get one row of game data",
      description: `Get one row of a game data sheet by ID through XIVAPI, e.g. Item 4 or Action 7385. Omit fields to see every field the row has, then ask again for just the ones you need.

Example: "What does item 4 do?" -> sheet="Item", row=4, fields=["Name","Description"]`,
      inputSchema: z.strictObject({
        sheet: sheetName.describe("Sheet name, e.g. 'Item'"),
        row: z.number().int().min(0).describe("Row ID"),
        fields: fieldsInput,
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ sheet, row, fields, language, response_format }, ctx) => {
      const r = await deps.xivapi.row({ sheet, row, fields, language: language ?? deps.config.defaultLanguage }, ctx.mcpReq.signal);
      if (response_format === "json") return json({ sheet, row_id: r.row_id, fields: r.fields });
      let out = rowBlock({ ...r, sheet });
      if (out.length > CHARACTER_LIMIT) out = `${out.slice(0, CHARACTER_LIMIT)}\n\n(Cut short: ask for specific fields.)`;
      return text(out);
    }
  );
}
