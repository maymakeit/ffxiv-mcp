# Per-job gear with materia: where the data lives and how we could get it

_Researched 2026-12-16 for `ffxiv_character_get_gear`. Primary sources only. Where the sandbox proxy blocked a host (fflogs.com, xivgear.app, etro.gg, ffxivteamcraft.com, archon.gg, kamori.goats.dev) the claim rests on GitHub source code or web search, and it says so._

## Short answer

No public source has **every** job's equipped gear for **any** character. Gear only leaves the game in two ways: the Lodestone (the job you logged out on), and Dalamud plugins that read game memory on the player's own PC and upload what they see. Tomestone.gg's job dropdown is built from its plugin's uploads, saved each time the player is on that job, and probably also from its Lodestone crawls over time.

What is realistic, best first:

1. **Tomestone's documented API with an API access token.** Tomestone publishes an OpenAPI spec. `GET /api/character/profile/{lodestoneId}?job=…` takes a Bearer token that any Tomestone user can create in their account settings. The `job` parameter is the per-job gear that Tomestone shows. This is the only path that gives per-job gear for characters other than our own, and it does not touch the bot wall: `/api/*` with `Accept: application/json` returns a clean JSON `401`, not the human check. Two things are still unverified: whether materia is in the JSON, and what Tomestone's terms say. Coverage is limited to characters whose owners run the Tomestone plugin (or the jobs Tomestone happened to crawl).
2. **Improve what we already scrape from the Lodestone.** The tooltip already carries the materia **stat line** (e.g. `Direct Hit Rate +54`), but our parser throws it away. This is a cheap fix for the current job and needs no new source.
3. **Plugin-made snapshots the user hands us.** XivGearExport, or Teamcraft's gearset sync over packet capture, turns in-game gearsets (with materia) into an xivgear.app or Teamcraft link. Then xivgear's public API returns items and materia as JSON. This is real equipped data, but it is a manual, user-driven snapshot for one job at a time.
4. **Our own Dalamud plugin** that reads `RaptureGearsetModule` (every saved gearset, with materia) and posts it to our server, authenticated through our XIVAuth-backed OAuth. This gives full coverage for the Owner, but it is a whole new client to build and maintain.

Not useful: **FFLogs** (no gear for FFXIV in its events), **XIVAuth** (identity only), **Universalis** (market only), **Lalachievements** (no evidence of gear; behind a Cloudflare challenge). **etro.gg and xivgear.app** hold planned sets, not equipped gear, unless a plugin exported them.

For materia IDs → stats, **XIVAPI v2** works: `Materia` row → `BaseParam` + `Value[grade]` (see the last section).

---

## 1. Tomestone.gg

### How it gets per-job gear

- **The plugin is open source (AGPL-3.0)** at https://github.com/TomestoneGG/Dalamud.Tomestone (HEAD `d9e6968`, 2026-05-10). It is **not** in the official Dalamud repo: there is no entry in https://github.com/goatcorp/DalamudPluginsD17 (only `OrangeGuidanceTomestone`, an unrelated plugin). It is served from the custom repo manifest https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/repo.json ("A presence and gear tracker that syncs your in-game job, zone, level and gear changes to the tomestone.gg web site", v0.4.0.14).
- **What it uploads.** `Features/Gear.cs` reads the **currently equipped** items. For each item, `Utils/DalamudUtils.cs` reads `slot->Materia` and `slot->MateriaGrades` and resolves them through the game's `Materia` sheet into `{name, stat, value, slot}`. It also sends the job, level, average item level, glamour, dyes and the character's attributes (crit, det, …). See the model in `Models/Gearset.cs`.
  https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/Features/Gear.cs
  https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/Models/Gearset.cs
- **Where it uploads.** `POST https://tomestone.gg/api/dalamud/update-gear/{name}/{world}` with `Authorization: Bearer <Dalamud token>`. The token comes from https://tomestone.gg/profile/account, and the character must be claimed on Tomestone (`403` = unclaimed). See `API/TomestoneAPI.cs` and onboarding in `UI/FirstLaunchUI.cs` (links to `/register`, `/import/character`, `/profile/account`).
  https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/API/TomestoneAPI.cs
- **Per job = one snapshot each time you play that job.** `DataHandler.HandleGearState` sends the current gear, skipping PvP and level sync. `Features/Gearsets.cs` *can* read every saved gearset (`RaptureGearsetModule`), but `HandleGearsetState` only logs a count ("TODO: Send gearset data to the server"). So Tomestone's per-job list fills in as the player switches jobs with the plugin running. It does not come all at once. (`DataHandler.cs` lines ~474–518.)
- **Inference, not verified:** the profile endpoint's `update` flag ("fetch fresh data from Lodestone") suggests Tomestone also stores Lodestone crawls, which would add last-logged-out-job snapshots for players who don't use the plugin.

### Is there an API?

Yes. Earlier research missed it because it only probed HTML pages.

- **Swagger UI:** https://tomestone.gg/api/documentation (no bot wall). **Spec:** https://tomestone.gg/api-docs?api-docs.json (OpenAPI 3.0, "Tomestone API 1.0.0").
- **Auth:** every path has security scheme `sanctum` (`apiKey` in the `Authorization` header, "Bearer <token>"), which is Laravel Sanctum personal tokens. Without a token, `curl -H 'Accept: application/json' https://tomestone.gg/api/character/profile/1` → `401 {"message":"Unauthenticated."}`. Without the Accept header, Laravel redirects to `/login`. That redirect is what earlier research saw.
- **Getting a token:** third-party plugins tell users to "Go to your Tomestone account settings → Create an API Access Token" (https://github.com/panmagic/ProgressPeeper/blob/main/ProgressPeeper/Plugin.Windows.cs). PassportCheckerReborn uses the same token for party lookups (https://github.com/FFXIV-CombatReborn/PassportCheckerReborn/blob/main/PassportCheckerReborn/Integrations/Tomestone/TomestoneService.cs).
- **Character endpoints:** `/api/character/profile/{id}` and `/{server}/{name}` (query `job`, `update`), `/clears/…`, `/activity/…`, `/progression-graph/…`, plus game-data lookups (`/item`, `/classjob`, `/stat`, …). The response schemas in the spec are empty (`[]`).
- **Response shape, from third parties:** a raid planner says it "Verified live 2026-08-08" that gear sits at `profile.currentGearSetAndAttributes.gearSet.gear[]`. Each entry is `{item:{id,name,itemLevel,icon,categoryId,categoryName}}`, with an off-hand only for shield jobs (https://github.com/aaronbcarlisle/ffxiv-raid-planner/blob/main/backend/app/services/tomestone_provider.py, test payload in `backend/tests/test_lodestone.py`). Their sample is trimmed and shows **no materia field**. Whether the API returns materia is **unverified**, though the plugin does upload it.
- **Private profiles:** a `403` whose JSON `error` mentions "hidden" means the owner hid that data (PassportCheckerReborn handles this).
- **Rate limits:** not documented in the spec. One consumer handles `429`.

### Login, terms, robots

- **Login method: not verified.** `/login`, `/privacy` and every other HTML page sit behind the "I am a human and not a bot" wall (it sets cookie `tomestone_human_verified`). `/terms`, `/terms-of-service`, `/privacy-policy`, `/about` and `/faq` all return 404. Web searches found no statement on Discord or XIVAuth login. Characters are "claimed" through `/import/character`.
- **robots.txt** (https://tomestone.gg/robots.txt): `User-agent: * / Content-Signal: search=yes,ai-train=no,use=reference / Allow: /`. It disallows named AI crawlers (ClaudeBot, anthropic-ai, GPTBot, CCBot, …). A user-triggered API call with the user's own token is a different thing from a crawler, but we should still ask Tomestone (Discord) before shipping.
- **Do not copy TomestoneViewer.** https://github.com/anomek/TomestoneViewer (`LowLevelTomestoneClient.cs`) injects a forged `tomestone_human_verified` cookie to scrape HTML. That is the bot-wall bypass we refused.

### How our server could use it

Add an optional `TOMESTONE_API_TOKEN` (the Owner's personal token) and call `GET /api/character/profile/{lodestoneId}?job=<abbr>` with `Accept: application/json` and a descriptive User-Agent. Cache results. Fall back to the Lodestone when there is no token, on `404`, or when the data is hidden. Before building, do one live call with a real token to confirm: the response for `job`, whether materia is included, and the list of jobs available.

## 2. The Lodestone

- **Only the current job.** The character page and `/equipment/tooltip/{slot}` show the gear of the job last logged out on. `/class_job/` lists levels only. Gearsets, glamour plates and the armoury chest are not published. The community selector sets model one "gearset" only (https://github.com/xivapi/lodestone-css-selectors/blob/main/profile/gearset.json), as does NetStone (`CharacterGear`).
- **Materia is there, with the stat line.** The tooltip has `ul.db-tooltip__materia > li > div.db-tooltip__materia__txt`, which holds the materia name, then `<br>`, then `<span class="db-tooltip__materia__txt--base">Direct Hit Rate +54</span>`. That is our own fixture `test/fixtures/lodestone-tooltip-materia.html`, matching a live fetch of character 741441 (whose slots happened to be empty: only `db-tooltip__materia__normal` sockets). NetStone tests assert materia names (`"Savage Aim Materia X"`, https://github.com/xivapi/NetStone/blob/main/NetStone.Test/Tests.cs). `lodestone-css-selectors` captures only the name before `<br/>`.
- **Gap in our code:** `parseGearTooltip` in `src/sources/lodestone.ts` deliberately strips the `span` (the test says "reads melded materia without their stat lines"). If we keep the span text, the current-job output gets `CRIT +54`-style values with no extra requests.
- **Freshness:** the Lodestone updates when the player logs out. Our server already fetches it on demand.

## 3. Other community sources

| Source | Equipped or planned | Per job | Materia | Access | Notes |
|---|---|---|---|---|---|
| FFLogs | neither (no gear) | n/a | no | OAuth client credentials | see below |
| xivgear.app | planned, or a plugin snapshot | one set per link | yes (item IDs) | public, no auth | needs a link from the user |
| etro.gg | planned | one set per link | yes | public JSON (unverified) | host blocked here |
| Teamcraft | user's own gearsets (manual, or synced from packet capture) | per saved set | yes (likely) | Firebase-backed app | unverified |
| Allagan Tools | local inventory incl. armoury | local only | shows materia count | in-game only | no upload |
| Lalachievements | no gear found | – | – | Cloudflare challenge (403) | – |
| Universalis | market data only | – | – | – | – |
| XIVAuth | identity and Characters only | – | – | OAuth | see ADR 0003 |

**FFLogs.** The public API v2 (`https://www.fflogs.com/api/v2/client`) uses the OAuth client-credentials flow against `https://www.fflogs.com/oauth/token` and sees only public reports (https://www.fflogs.com/api/docs, via web search; the host is blocked here). FFLogs v2's own help pages also live at https://www.archon.gg/ffxiv/articles/help/api-documentation. But for FFXIV the `combatantinfo` event's `gear` array is empty. xivanalysis types it as `gear: [] // unused in xiv` (https://github.com/xivanalysis/xivanalysis/blob/main/src/reportSources/legacyFflogs/eventTypes.ts). FFLogs gives stats, item level and job per fight, but no items or materia.

**xivgear.app.** It has a documented public API: `GET https://api.xivgear.app/basedata?url=<xivgear link>` returns gear items and materia, and `/fulldata` adds computed stats. The etiquette asks for a User-Agent, at most 3 concurrent `fulldata` requests and at most 1200 per hour (https://github.com/xiv-gear-planner/gear-planner/blob/main/API_DOC.md; Swagger at https://api.xivgear.app/swagger-ui). Sets are plans unless they come from **XivGearExport** (https://github.com/VioletStardustXIV/XivGearExport). That plugin reads the equipped items, or any saved gearset through `RaptureGearsetModule` plus its per-item `Materia`/`MateriaGrade`, and posts them to `api.xivgear.app/shortlink/`. A tool could accept an xivgear link and return its gear. That gives real data, but one job at a time, and only when the user makes it.

**Teamcraft** has "import from pcap" and "sync from pcap" gearset popups (https://github.com/ffxiv-teamcraft/ffxiv-teamcraft/tree/master/apps/client/src/app/modules/gearsets), so its desktop app can capture in-game gearsets. Whether those can be read publicly or through an API is unverified.

**Allagan Tools** (https://github.com/Critical-Impact/InventoryTools) tracks the armoury chest and has materia columns and filters, but it is local to the player's PC. We found no upload or API.

**Our own plugin (option 4).** The same game structure Tomestone and XivGearExport use (`FFXIVClientStructs` `RaptureGearsetModule.GearsetItem` with `Materia`/`MateriaGrades`, see `XivGearExport/XivGearSet.cs` `GetGearsetItemMateriaIds`) lists every saved gearset at once, with materia. It could post to an endpoint on our server, authenticated with our OAuth (ADR 0003). It's a full client project: a Dalamud API bump each patch and a custom plugin repo. Only worth it if Tomestone doesn't work out.

## 4. XIVAPI v2: materia IDs → stats

You only need this if a source gives IDs (Tomestone's own model has name, stat and value already; the Lodestone gives text).

- Row by materia type: `GET https://v2.xivapi.com/api/sheet/Materia/15?fields=BaseParam.Name,Value,Item[].Name` → `BaseParam.Name = "Critical Hit"`, `Item[0..11]` = "Savage Aim Materia I…XII", `Value = [1,2,3,4,6,16,8,24,12,36,18,54,…]`. The stat for grade *g* (0-based) is `Value[g]`, so XII (index 11) gives Critical Hit +54.
- Reverse lookup from a materia **item** ID (what xivgear stores): `GET https://v2.xivapi.com/api/search?sheets=Materia&query=Item[]=41772&fields=BaseParam.Name,Value` → row 15. The item's index in `Item[]` is the grade.
- From the in-game pair (materia type, grade), as the plugins read it: row = type, `Item[grade]` is the materia item, `Value[grade]` is the stat (the same lookup Tomestone does in `DalamudUtils.GetMateria`).
- Tested live 2026-12-16 (schema `exdschema@2:rev:e773c41…`).

## Open questions

Answered by a live call with the Owner's token (2026-12-16, from the homelab):

- **Materia: yes.** Each `gear[].materia[]` has `item` (id, name) and `attributeText` such as `CRIT+54`, plus `overmeld`.
- **`?job=` takes the Job's English name, capitalised** (`Warrior` works; `warrior`, `WAR` and the job ID `21` are silently ignored). An ignored or unknown value returns the default Gearset (the most recent, here Pictomancer), so always check that `profile.currentJob.name` matches the Job asked for.
- **Rate limit: 60 requests a minute per token**, reported in `x-ratelimit-limit` / `x-ratelimit-remaining`.
- `profile.gearSets` is a list of encounters, not per-Job Gearsets. `lastUpdated` is a Unix timestamp.

Still open:

3. Tomestone's terms of service and privacy policy. They are behind the bot wall or missing (404). Is third-party use of personal API tokens allowed? Ask the Tomestone team.
4. How does Tomestone log people in (Discord, XIVAuth, email)? Not visible without passing the bot wall.
5. Does Tomestone store Lodestone crawls as per-job snapshots (the `update` flag hints at it)? If so, that would widen coverage beyond plugin users.
6. etro.gg's current API and status, and whether Teamcraft gearsets can be read publicly. The hosts were blocked here.
7. FFLogs: confirm from the live v2 schema that FFXIV `combatantinfo.gear` is still empty (our evidence is xivanalysis's type and comment).
