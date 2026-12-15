/**
 * Self-check against the LIVE sources: starts the built server over stdio, calls every tool,
 * exits non-zero on any failure. Run with: npm run build && npm run smoke
 * Needs internet access to ffxivcollect.com, v2.xivapi.com, universalis.app and the Lodestone.
 */
import { strict as assert } from "node:assert";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";

// Pass proxy settings through, so the smoke test also runs behind an HTTPS proxy (NODE_USE_ENV_PROXY=1).
const passThrough = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_EXTRA_CA_CERTS"];
const proxyEnv = Object.fromEntries(passThrough.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));

const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    env: { ...getDefaultEnvironment(), ...proxyEnv, OWNER_LODESTONE_IDS: process.env.OWNER_LODESTONE_IDS ?? "1" }
  })
);

const { tools } = await client.listTools();
console.error(`tools: ${tools.map((t) => t.name).join(", ")}`);
assert.equal(tools.length, 11);

async function call(name: string, args: Record<string, unknown>, expectError = false) {
  const r = await client.callTool({ name, arguments: args });
  const body = (r.content as { type: string; text: string }[]).map((c) => c.text).join("\n");
  console.error(`\n### ${name} ${JSON.stringify(args)}${r.isError ? " (error)" : ""}\n${body.slice(0, 600)}`);
  assert.equal(Boolean(r.isError), expectError, `${name} isError=${r.isError}: ${body}`);
  return { ...r, body };
}

await call("ffxiv_character_find", { name: "Kaz Wolfe", world: "Balmung" });
await call("ffxiv_character_get_summary", {});
await call("ffxiv_character_list_collectibles", { collection: "mounts", status: "missing", limit: 3 });
await call("ffxiv_character_list_collectibles", { collection: "achievements", status: "owned" }, true); // private on character 1
await call("ffxiv_collection_search", { collection: "mounts", name_contains: "chocobo", limit: 3 });
await call("ffxiv_collection_get_collectible", { collection: "mounts", id: 1 });
await call("ffxiv_data_search", { sheets: ["Item"], query: 'Name~"potion"', limit: 3 });
await call("ffxiv_data_get_row", { sheet: "Item", row: 4, fields: ["Name", "Description"] });
await call("ffxiv_market_get_prices", { items: ["Hi-Potion", 5333], scope: "Light", listings: 2 });
const json = await call("ffxiv_market_get_history", { items: [5333], scope: "Light", sales: 3, response_format: "json" });
assert.ok(json.structuredContent, "json mode returns structuredContent");
const gear = await call("ffxiv_character_get_gear", { lodestone_id: "41311566" }); // the Owner's Main
assert.match(gear.body, /average item level \d+/);
const recipe = await call("ffxiv_data_get_recipes", { item: 5333, scope: "Light" });
assert.match(recipe.body, /Moko Grass/);
assert.match(recipe.body, /Total on Light/);
const notCraftable = await call("ffxiv_data_get_recipes", { item: "Moko Grass" });
assert.match(notCraftable.body, /not craftable/);
await call("ffxiv_collection_search", { collection: "dragons" }, true); // invalid input

await client.close();
console.error("\nSmoke test passed");
