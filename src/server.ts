/** createServer(): a fresh McpServer per connection (stdio) or per request (HTTP). */
import { McpServer } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";
import type { Identity } from "./identity.js";
import { RateLimiter } from "./ratelimit.js";
import { FfxivCollect } from "./sources/ffxivcollect.js";
import { Lodestone } from "./sources/lodestone.js";
import { Tomestone } from "./sources/tomestone.js";
import { Universalis } from "./sources/universalis.js";
import { Xivapi } from "./sources/xivapi.js";
import { registerCharacterTools } from "./tools/character.js";
import { registerCollectionTools } from "./tools/collection.js";
import { registerDataTools } from "./tools/data.js";
import { registerMarketTools } from "./tools/market.js";
import { registerRecipeTools } from "./tools/recipe.js";
import type { Deps } from "./tools/shared.js";

export const SERVER_NAME = "ffxiv-mcp-server";
export const SERVER_VERSION = "0.1.0";

/** Clients and the limiter live for the whole process; servers are cheap and per request. */
export function createSources(config: Config) {
  return {
    limiter: new RateLimiter(config.guestCallsPerMinute),
    collect: new FfxivCollect(config.userAgent),
    xivapi: new Xivapi(config.userAgent),
    universalis: new Universalis(config.userAgent),
    lodestone: new Lodestone(config.userAgent),
    tomestone: config.tomestoneToken ? new Tomestone({ token: config.tomestoneToken, userAgent: config.userAgent }) : undefined
  };
}

export function createServer(config: Config, sources: ReturnType<typeof createSources>, identity: Identity): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Final Fantasy XIV data. 'My'/'I' means the caller's Main Character unless a lodestone_id is given. " +
        "Find Lodestone IDs with ffxiv_character_find. Collection data comes from FFXIV Collect, game data from XIVAPI, " +
        "market prices from Universalis, gear from the Lodestone and Tomestone.gg. Everything is read-only."
    }
  );
  const deps: Deps = { config, identity, ...sources };
  registerCharacterTools(server, deps);
  registerCollectionTools(server, deps);
  registerDataTools(server, deps);
  registerMarketTools(server, deps);
  registerRecipeTools(server, deps);
  return server;
}
