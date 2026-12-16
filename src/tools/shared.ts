/** What every tool needs: dependencies, the caller's Identity, input pieces and output helpers. */
import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { LANGUAGES, type Config } from "../config.js";
import type { Identity } from "../identity.js";
import type { RateLimiter } from "../ratelimit.js";
import type { FfxivCollect } from "../sources/ffxivcollect.js";
import type { Lodestone } from "../sources/lodestone.js";
import type { Tomestone } from "../sources/tomestone.js";
import type { Universalis } from "../sources/universalis.js";
import type { Xivapi } from "../sources/xivapi.js";

export const CHARACTER_LIMIT = 25_000;

export interface Deps {
  config: Config;
  identity: Identity;
  limiter: RateLimiter;
  collect: FfxivCollect;
  xivapi: Xivapi;
  universalis: Universalis;
  lodestone: Lodestone;
  /** Present when the Owner's Tomestone token is configured. */
  tomestone?: Tomestone;
}

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

export const languageInput = z.enum(LANGUAGES).optional().describe("Language for names and descriptions: en, de, fr or ja. Defaults to the server's language.");
export const formatInput = z.enum(["markdown", "json"]).default("markdown").describe("'markdown' for readable text, 'json' for structured data");
export const lodestoneIdInput = z
  .string()
  .regex(/^\d+$/, "a Lodestone ID is a number, e.g. 12345678")
  .optional()
  .describe("Lodestone ID of the Character. Omit for the caller's Main. Use ffxiv_character_find to look one up by name.");

/** The Character a request is about: the given one, or the caller's Main. */
export function resolveCharacter(deps: Deps, lodestoneId: string | undefined): string {
  if (lodestoneId) return lodestoneId;
  const main = deps.identity.lodestoneIds[0];
  if (main) return main;
  if (deps.identity.tier === "guest") {
    throw new Error(
      "You have no verified Character on XIVAuth, so there is no 'my' Character. Verify one at https://xivauth.net and reconnect, " +
        "or pass lodestone_id (find it with ffxiv_character_find)."
    );
  }
  throw new Error("No Character given and no Main is configured. Pass lodestone_id, or find it with ffxiv_character_find.");
}

export function text(markdown: string): CallToolResult {
  return { content: [{ type: "text", text: markdown }] };
}

export function json(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

/**
 * Renders one page of items, halving it until the text fits under CHARACTER_LIMIT, so the
 * response is never cut mid-item and next_offset always points at the first item left out.
 */
export function paginate<T>(
  all: T[],
  offset: number,
  limit: number,
  format: "markdown" | "json",
  render: (page: T[], meta: { total: number; offset: number; nextOffset?: number }) => string,
  key = "items"
): CallToolResult {
  let page = all.slice(offset, offset + limit);
  for (;;) {
    const next = offset + page.length;
    const meta = { total: all.length, offset, ...(next < all.length ? { nextOffset: next } : {}) };
    const data = { total: all.length, count: page.length, offset, has_more: next < all.length, ...(next < all.length ? { next_offset: next } : {}), [key]: page };
    const out = format === "json" ? JSON.stringify(data, null, 2) : render(page, meta);
    if (out.length <= CHARACTER_LIMIT || page.length <= 1) {
      return format === "json" ? { content: [{ type: "text", text: out }], structuredContent: data } : text(out);
    }
    page = page.slice(0, Math.ceil(page.length / 2));
  }
}

export function moreHint(meta: { nextOffset?: number }): string {
  return meta.nextOffset !== undefined ? `\n\nMore results: call again with offset=${meta.nextOffset}.` : "";
}

type ToolConfig<S extends z.ZodObject> = { title: string; description: string; inputSchema: S };

/** registerTool plus the per-Identity rate limit, which every tool must go through. */
export function registerFfxivTool<S extends z.ZodObject>(
  server: McpServer,
  deps: Deps,
  name: string,
  config: ToolConfig<S>,
  handler: (args: z.infer<S>, ctx: ServerContext) => Promise<CallToolResult>
): void {
  server.registerTool(name, { ...config, annotations: READ_ONLY }, (async (args: z.infer<S>, ctx: ServerContext) => {
    deps.limiter.check(deps.identity);
    return handler(args, ctx);
  }) as never);
}
