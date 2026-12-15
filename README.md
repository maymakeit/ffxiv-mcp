# ffxiv-mcp

An MCP server that gives an AI assistant read-only access to Final Fantasy XIV data:

| Source | What it provides | Auth |
|---|---|---|
| [FFXIV Collect](https://ffxivcollect.com) | Collections (mounts, minions, achievements…) and a Character's owned/missing entries | none, non-commercial use |
| [XIVAPI v2](https://v2.xivapi.com) | The game's own data sheets (items, actions, quests, recipes…) | none |
| [Universalis](https://universalis.app) | Market board prices and sale history | none |
| [Lodestone](https://na.finalfantasyxiv.com/lodestone/) | Character search by name and equipped gear (scraped, no API) | none |

The words used here (Character, Main, Collection, Collectible, World…) are defined in [CONTEXT.md](CONTEXT.md). Design decisions are in [docs/adr](docs/adr).

## Tools

| Tool | Use it to |
|---|---|
| `ffxiv_character_find` | Find a Character's Lodestone ID by name and World |
| `ffxiv_character_get_summary` | See a Character's completion for every Collection |
| `ffxiv_character_list_collectibles` | List what a Character owns or is missing in one Collection, with how to obtain it |
| `ffxiv_character_get_gear` | See a Character's equipped gear: item levels, materia, glamour, job and average item level |
| `ffxiv_collection_search` | Search a Collection by name, patch or raw filters |
| `ffxiv_collection_get_collectible` | Get every detail of one Collectible |
| `ffxiv_data_search` | Search game data sheets with XIVAPI's query syntax |
| `ffxiv_data_get_row` | Get one row of a game data sheet |
| `ffxiv_data_get_recipes` | How to craft an Item: job, level, ingredients, and optionally their market cost |
| `ffxiv_market_get_prices` | Current market board listings and prices (item names or IDs) |
| `ffxiv_market_get_history` | Recent sales and price range |

Character tools default to the Owner's **Main** when no `lodestone_id` is given. Every tool takes `response_format` (`markdown` or `json`) and most take `language` (`en`, `de`, `fr`, `ja`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TRANSPORT` | `stdio` | `stdio` for a local client, `http` for Streamable HTTP |
| `PORT` / `HOST` | `8000` / `::` (all IPv4 and IPv6) | HTTP listen address |
| `PUBLIC_URL` | `http://localhost:8000/mcp` | Public URL of the MCP endpoint; also the token audience |
| `ALLOWED_HOSTS` | host of `PUBLIC_URL` | Comma-separated `Host` headers to accept |
| `AUTH_MODE` | `oidc` over HTTP, `none` on stdio | `none` is refused unless `HOST` is localhost |
| `OIDC_ISSUER` | `https://auth.maymakeit.dev` | Authorization server whose JWTs are accepted |
| `OIDC_CLIENT_ID` | (any) | Only accept tokens issued to this client |
| `OWNER_LODESTONE_IDS` | (none) | Owner's Characters, comma-separated; the first is the Main |
| `DEFAULT_LANGUAGE` | `en` | `en`, `de`, `fr` or `ja` |
| `GUEST_CALLS_PER_MINUTE` | `20` | Tool calls per minute for Guests (no Guests exist until XIVAuth login lands) |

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

Behind an HTTPS proxy, run the smoke test with `NODE_USE_ENV_PROXY=1` (Node 22.21+), and `NODE_EXTRA_CA_CERTS` if the proxy has its own CA; both are passed to the server it starts.

## Deployment (homelab)

A Coolify application built from this repository's `Dockerfile` ([ADR 0002](docs/adr/0002-coolify-managed-deploy.md)). Redeploy from Coolify after merging to `main`: GitHub's push webhook can't reach Coolify yet, because the Coolify dashboard sits behind Authelia.

- **Coolify app**: public GitHub repo `maymakeit/ffxiv-mcp`, branch `main`, build pack Dockerfile, port `8000`, domains `https://ffxiv.maymakeit.dev` and `https://ffxiv.maymakeit.com`, memory limit 256 MB (the box has no swap), health check `/healthz` on host `127.0.0.1`.
- **Environment**: `TRANSPORT=http`, `PUBLIC_URL=https://ffxiv.maymakeit.dev/mcp`, `ALLOWED_HOSTS=ffxiv.maymakeit.dev,ffxiv.maymakeit.com`, `OIDC_CLIENT_ID=claude-ffxiv-mcp`, `OWNER_LODESTONE_IDS=<Main>,<Alts>`.
- **Authelia**: an OIDC client `claude-ffxiv-mcp` like vault-mcp's (confidential, PKCE S256, redirect `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`, audience `https://ffxiv.maymakeit.dev/mcp`, JWT access tokens).
- **Check**: `curl -i https://ffxiv.maymakeit.dev/mcp` must answer **401** with a `WWW-Authenticate` header.
- **Connect**: Claude → Settings → Connectors → Add custom connector → `https://ffxiv.maymakeit.dev/mcp`, with the client ID and secret under Advanced settings.

## Credits

Data from FFXIV Collect, XIVAPI, Universalis and the Lodestone. FINAL FANTASY XIV © SQUARE ENIX CO., LTD.
