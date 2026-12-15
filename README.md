# ffxiv-mcp

An MCP server that gives an AI assistant read-only access to Final Fantasy XIV data:

| Source | What it provides | Auth |
|---|---|---|
| [FFXIV Collect](https://ffxivcollect.com) | Collections (mounts, minions, achievements…) and a Character's owned/missing entries | none, non-commercial use |
| [XIVAPI v2](https://v2.xivapi.com) | The game's own data sheets (items, actions, quests, recipes…) | none |
| [Universalis](https://universalis.app) | Market board prices and sale history | none |
| [Lodestone](https://na.finalfantasyxiv.com/lodestone/) | Character search by name (scraped, no API) | none |

The words used here (Character, Main, Collection, Collectible, World…) are defined in [CONTEXT.md](CONTEXT.md). Design decisions are in [docs/adr](docs/adr).

## Tools

| Tool | Use it to |
|---|---|
| `ffxiv_character_find` | Find a Character's Lodestone ID by name and World |
| `ffxiv_character_get_summary` | See a Character's completion for every Collection |
| `ffxiv_character_list_collectibles` | List what a Character owns or is missing in one Collection, with how to obtain it |
| `ffxiv_collection_search` | Search a Collection by name, patch or raw filters |
| `ffxiv_collection_get_collectible` | Get every detail of one Collectible |
| `ffxiv_data_search` | Search game data sheets with XIVAPI's query syntax |
| `ffxiv_data_get_row` | Get one row of a game data sheet |
| `ffxiv_market_get_prices` | Current market board listings and prices (item names or IDs) |
| `ffxiv_market_get_history` | Recent sales and price range |

Character tools default to the caller's **Main** when no `lodestone_id` is given: the Owner's configured Main, or a Guest's own first verified Character. Every tool takes `response_format` (`markdown` or `json`) and most take `language` (`en`, `de`, `fr`, `ja`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TRANSPORT` | `stdio` | `stdio` for a local client, `http` for Streamable HTTP |
| `PORT` / `HOST` | `8000` / `::` (all IPv4 and IPv6) | HTTP listen address |
| `PUBLIC_URL` | `http://localhost:8000/mcp` | Public URL of the MCP endpoint; also the token audience |
| `ALLOWED_HOSTS` | host of `PUBLIC_URL` | Comma-separated `Host` headers to accept |
| `AUTH_MODE` | `xivauth` over HTTP, `none` on stdio | `none` is refused unless `HOST` is localhost |
| `XIVAUTH_CLIENT_ID` / `XIVAUTH_CLIENT_SECRET` | (required for `xivauth`) | This server's OAuth client at xivauth.net |
| `AUTH_SECRET` | (required for `xivauth`) | 32+ random characters; signs the tokens this server issues. Changing it signs everyone out |
| `XIVAUTH_SCOPES` | `user character refresh` | Scopes asked of XIVAuth |
| `XIVAUTH_URL` | `https://xivauth.net` | |
| `REDIRECT_HOSTS` | `claude.ai,claude.com,localhost,127.0.0.1` | Hosts MCP clients may register as redirect targets (`*.example.com` allowed) |
| `OWNER_LODESTONE_IDS` | (none) | Owner's Characters, comma-separated; the first is the Main |
| `DEFAULT_LANGUAGE` | `en` | `en`, `de`, `fr` or `ja` |
| `GUEST_CALLS_PER_MINUTE` | `20` | Tool calls per minute per Guest; the Owner is never limited |

## Sign-in

Over HTTP the server is its own small OAuth authorization server ([ADR 0003](docs/adr/0003-own-oauth-server-backed-by-xivauth.md)). An MCP client needs only the URL: it discovers the server, registers itself, and sends the user to log in with [XIVAuth](https://xivauth.net). Whoever XIVAuth has verified as owning the Owner's Main is the **Owner**; anyone else with an XIVAuth account is a **Guest**, limited to `GUEST_CALLS_PER_MINUTE` tool calls. There is no anonymous access.

Guests' verified Lodestone IDs live only inside the tokens issued to them; nothing about a Guest is stored or logged (XIVAuth's developer agreement forbids tracking users).

## Local use

```bash
npm ci && npm run build
claude mcp add ffxiv -e OWNER_LODESTONE_IDS=12345678 -- node /path/to/ffxiv-mcp/dist/index.js
```

## Development

```bash
npm test          # unit tests, no network
npm run build
npm run smoke     # calls every tool against the live sources; needs internet
```

## Deployment (homelab)

A Coolify application built from this repository's `Dockerfile` ([ADR 0002](docs/adr/0002-coolify-managed-deploy.md)). Redeploy from Coolify after merging to `main`: GitHub's push webhook can't reach Coolify yet, because the Coolify dashboard sits behind Authelia.

- **Coolify app**: public GitHub repo `maymakeit/ffxiv-mcp`, branch `main`, build pack Dockerfile, port `8000`, domains `https://ffxiv.maymakeit.dev` and `https://ffxiv.maymakeit.com`, memory limit 256 MB (the box has no swap), health check `/healthz` on host `127.0.0.1`.
- **Environment**: `TRANSPORT=http`, `PUBLIC_URL=https://ffxiv.maymakeit.dev/mcp`, `ALLOWED_HOSTS=ffxiv.maymakeit.dev,ffxiv.maymakeit.com`, `OWNER_LODESTONE_IDS=<Main>,<Alts>`, `XIVAUTH_CLIENT_ID`, `XIVAUTH_CLIENT_SECRET` and `AUTH_SECRET` (both secrets kept in `/root/ffxiv-mcp/secrets/` on the homelab).
- **XIVAuth**: an OAuth client at xivauth.net (confidential, `authorization_code`, scopes `user`, `character`, `character:all`, `refresh`, redirect `https://ffxiv.maymakeit.dev/oauth/xivauth/callback`).
- **Check**: `curl -i https://ffxiv.maymakeit.dev/mcp` must answer **401** with a `WWW-Authenticate` header.
- **Connect**: Claude → Settings → Connectors → Add custom connector → `https://ffxiv.maymakeit.dev/mcp`. Nothing under Advanced settings.

## Credits

Data from FFXIV Collect, XIVAPI, Universalis and the Lodestone. FINAL FANTASY XIV © SQUARE ENIX CO., LTD.
