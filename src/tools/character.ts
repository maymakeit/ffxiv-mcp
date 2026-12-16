import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { COLLECTION_NAMES, type Collectible } from "../sources/ffxivcollect.js";
import { findGear, formatWhen, type GearOutcome, type GearSourceName } from "../gear.js";
import type { EquippedGear, Materia } from "../sources/lodestone.js";
import {
  formatInput,
  json,
  languageInput,
  lodestoneIdInput,
  moreHint,
  paginate,
  registerFfxivTool,
  resolveCharacter,
  text,
  type Deps
} from "./shared.js";

interface Progress {
  count?: number;
  total?: number;
  public?: boolean;
  points?: number;
  points_total?: number;
}

export function collectibleLine(c: Collectible): string {
  const bits = [`**${c.name}** (id ${c.id})`];
  if (c.patch) bits.push(`patch ${c.patch}`);
  if (c.owned) bits.push(`${c.owned} of players own it`);
  const source = c.sources?.[0];
  if (source) bits.push(`from ${source.type}: ${source.text}`);
  return `- ${bits.join(" · ")}`;
}

function materiaText(m: Materia): string {
  if (!m.stat) return m.name;
  return `${m.name} (${m.stat}${m.value !== undefined ? ` +${m.value}` : ""})`;
}

const SOURCE_LINE: Record<GearSourceName, (when: string) => string> = {
  Lodestone: (when) =>
    `Source: the Lodestone, read ${when}. It shows the Job the Character last logged out on, and updates when they log out or change gear in game, so it can lag behind.`,
  Tomestone: (when) => `Source: Tomestone.gg, last updated ${when}. Tomestone keeps the last Gearset it saw for each Job, so it can be out of date.`
};

export function gearMarkdown(g: EquippedGear, from: { source: GearSourceName; asOf?: Date; notes: string[] }, now: number = Date.now()): string {
  const lines = [
    `# ${g.name}${g.world ? ` — ${g.world}` : ""}${g.dataCenter ? ` [${g.dataCenter}]` : ""}`,
    [g.job ? `${g.job}${g.level ? ` Lv. ${g.level}` : ""}` : g.level ? `Level ${g.level}` : "", g.averageItemLevel !== undefined ? `average item level ${g.averageItemLevel}` : "", `Lodestone ID ${g.lodestoneId}`]
      .filter(Boolean)
      .join(" · "),
    SOURCE_LINE[from.source](formatWhen(from.asOf, now)),
    ...from.notes,
    "",
    "| Slot | Item | iLvl | Materia | Glamour |",
    "|---|---|---|---|---|"
  ];
  for (const p of g.gear) {
    const glamour = p.glamour ? `${p.glamour}${p.dyes.length ? ` (${p.dyes.join(", ")})` : ""}` : p.dyes.length ? `dyed ${p.dyes.join(", ")}` : "";
    lines.push(`| ${p.slotName} | ${p.name} | ${p.itemLevel ?? ""} | ${p.materia.map(materiaText).join(", ")} | ${glamour} |`);
  }
  if (!g.gear.length) lines.push("| — | Nothing equipped | | | |");
  lines.push("", "Average item level is calculated the game's way.");
  return lines.join("\n");
}

export function noGearMarkdown(outcome: Extract<GearOutcome, { found: false }>): string {
  return [outcome.message, ...outcome.notes].join("\n");
}

function gearJson(outcome: GearOutcome): Record<string, unknown> {
  if (!outcome.found) return { found: false, job: outcome.job, message: outcome.message, notes: outcome.notes };
  return {
    found: true,
    source: outcome.source,
    as_of: outcome.asOf?.toISOString() ?? null,
    compared: outcome.compared.map((c) => ({ source: c.source, job: c.job ?? null, as_of: c.asOf?.toISOString() ?? null, average_item_level: c.averageItemLevel ?? null })),
    notes: outcome.notes,
    ...outcome.gear
  };
}

export function registerCharacterTools(server: McpServer, deps: Deps): void {
  registerFfxivTool(
    server,
    deps,
    "ffxiv_character_find",
    {
      title: "Find a Character",
      description: `Search the Lodestone for Characters by name and return their Lodestone IDs, Worlds and Data Centers.

Use this first when the user names a Character ("Kaz Wolfe on Balmung") and you need its Lodestone ID for the other ffxiv_character_* tools.
Examples:
  - "Find Kaz Wolfe on Balmung" -> name="Kaz Wolfe", world="Balmung"
  - "Is there a G'raha Tia on Light?" -> name="G'raha Tia", world="Light"`,
      inputSchema: z.strictObject({
        name: z.string().min(2).max(40).describe("Full or partial Character name, e.g. 'Kaz Wolfe'"),
        world: z.string().min(2).max(30).optional().describe("World (e.g. 'Phoenix') or Data Center (e.g. 'Light') to narrow the search"),
        response_format: formatInput
      })
    },
    async ({ name, world, response_format }, ctx) => {
      const hits = await deps.lodestone.findCharacter(name, world, ctx.mcpReq.signal);
      if (response_format === "json") return json({ count: hits.length, characters: hits });
      if (!hits.length) return text(`No Characters named '${name}'${world ? ` on ${world}` : ""} on the Lodestone. Check the spelling, or drop the World.`);
      return text(
        [`# Characters matching '${name}'${world ? ` on ${world}` : ""}`, "", ...hits.map((h) => `- **${h.name}** — ${h.world} [${h.dataCenter}] — Lodestone ID ${h.lodestoneId}`)].join("\n")
      );
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_character_get_summary",
    {
      title: "Get a Character's collection summary",
      description: `Get a Character's profile and completion progress for every Collection (mounts, minions, achievements…) from FFXIV Collect.

Omit lodestone_id for the caller's Main. Shows owned/total per Collection and whether it is public. Use ffxiv_character_list_collectibles to see which entries are owned or missing.
Examples:
  - "How many mounts do I have?" -> (no arguments)
  - "Show my alt 12345678's progress" -> lodestone_id="12345678"`,
      inputSchema: z.strictObject({ lodestone_id: lodestoneIdInput, response_format: formatInput })
    },
    async ({ lodestone_id, response_format }, ctx) => {
      const id = resolveCharacter(deps, lodestone_id);
      const c = await deps.collect.character(id, ctx.mcpReq.signal);
      if (response_format === "json") return json(c as Record<string, unknown>);
      const lines = [
        `# ${c.name} — ${c.server} [${c.data_center}]`,
        `Lodestone ID ${id} · last updated on FFXIV Collect ${c.last_parsed?.slice(0, 10) ?? "never"}${c.verified ? " · verified" : ""}`,
        "",
        "| Collection | Owned | Total | % |",
        "|---|---|---|---|"
      ];
      for (const [key, value] of Object.entries(c)) {
        const p = value as Progress;
        if (!p || typeof p !== "object" || typeof p.total !== "number" || !p.total) continue;
        const priv = p.public === false ? " (private)" : "";
        lines.push(`| ${key}${priv} | ${p.count ?? 0} | ${p.total} | ${(((p.count ?? 0) / p.total) * 100).toFixed(1)} |`);
      }
      lines.push("", "Only achievements, mounts, minions, facewear, emotes and some relics sync from the Lodestone automatically; the rest are tracked by hand on FFXIV Collect.");
      return text(lines.join("\n"));
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_character_list_collectibles",
    {
      title: "List a Character's owned or missing collectibles",
      description: `List what a Character owns, or is missing, in one Collection, from FFXIV Collect.

Omit lodestone_id for the caller's Main. Missing entries include how to obtain them, so this answers "what mounts am I missing and where do I get them?". Paginated with limit/offset.
Examples:
  - "Which minions am I missing?" -> collection="minions", status="missing"
  - "List my alt's owned mounts" -> collection="mounts", status="owned", lodestone_id="12345678"`,
      inputSchema: z.strictObject({
        collection: z.enum(COLLECTION_NAMES).describe("Which Collection"),
        status: z.enum(["owned", "missing"]).default("missing").describe("'owned' or 'missing'"),
        lodestone_id: lodestoneIdInput,
        name_contains: z.string().max(60).optional().describe("Only entries whose name contains this text (case-insensitive)"),
        limit: z.number().int().min(1).max(200).default(50).describe("Maximum entries to return"),
        offset: z.number().int().min(0).default(0).describe("Entries to skip, for pagination"),
        language: languageInput,
        response_format: formatInput
      })
    },
    async ({ collection, status, lodestone_id, name_contains, limit, offset, language, response_format }, ctx) => {
      const id = resolveCharacter(deps, lodestone_id);
      let all = await deps.collect.characterCollectibles(id, collection, status, language ?? deps.config.defaultLanguage, ctx.mcpReq.signal);
      if (name_contains) all = all.filter((c) => c.name.toLowerCase().includes(name_contains.toLowerCase()));
      return paginate(all, offset, limit, response_format, (page, meta) => {
        if (!meta.total) return `Lodestone ID ${id} has no ${status} ${collection}${name_contains ? ` matching '${name_contains}'` : ""}.`;
        return [`# ${status === "owned" ? "Owned" : "Missing"} ${collection} — Lodestone ID ${id}`, `Showing ${page.length} of ${meta.total}.`, "", ...page.map(collectibleLine)].join("\n") + moreHint(meta);
      }, collection);
    }
  );

  registerFfxivTool(
    server,
    deps,
    "ffxiv_character_get_gear",
    {
      title: "Get a Character's gear for a Job",
      description: `Get a Character's gear for one Job: each slot's Item and item level, melded Materia with their stat and value, glamour and dyes (Lodestone only), plus the Job and average item level.

Gear comes from the Lodestone (only the Job the Character last logged out on) or Tomestone.gg (a Gearset per Job it has seen); when both have it, the higher average item level wins (the newest on a tie). The answer says which Source it came from and when, and each Source's average item level. Without job: the Character's Main Job if one is set, else the Gearset with the highest average item level. Omit lodestone_id for the caller's Main. If no Source has the Job, it says so.
Examples:
  - "What am I wearing?" -> (no arguments)
  - "Show my Warrior gear" -> job="Warrior"
  - "What's my alt's gear?" -> lodestone_id="12345678"`,
      inputSchema: z.strictObject({
        lodestone_id: lodestoneIdInput,
        job: z
          .string()
          .min(3)
          .max(30)
          .regex(/^[\p{L} '-]+$/u, "a Job name such as 'Warrior' or abbreviation such as 'WAR'")
          .optional()
          .describe("Job, by English name ('Dark Knight') or abbreviation ('DRK'). Omit for the Main Job, or the Gearset with the highest average item level."),
        response_format: formatInput
      })
    },
    async ({ lodestone_id, job, response_format }, ctx) => {
      const id = resolveCharacter(deps, lodestone_id);
      const mainJob = deps.config.ownerMainJobs[id];
      const outcome = await findGear(deps, id, { ...(job ? { job } : {}), ...(mainJob ? { mainJob } : {}) }, ctx.mcpReq.signal);
      if (response_format === "json") return json(gearJson(outcome));
      return text(outcome.found ? gearMarkdown(outcome.gear, outcome) : noGearMarkdown(outcome));
    }
  );
}
