# Guests' Tomestone.gg tokens: can we collect and use them safely?

_Researched 2026-12-16. Primary sources only, each claim has a URL. Tomestone's HTML pages (account settings, terms, privacy) sit behind a "confirm you are human" wall that we did not bypass, so anything that only those pages could confirm is marked **unverified**._

## Short answer

**It can be done safely, but right now it is not worth doing.**

- Tomestone has **no delegated auth**: no OAuth, no "Sign in with Tomestone", no app registration and no documented scopes. The only way to act as a Guest is for the Guest to paste a personal token, and that token is a long-lived account credential.
- The Owner's token already reads every public profile. As far as we can prove, a Guest's token adds only two things: **its own rate-limit bucket** (likely, not verified), and **possibly the Guest's own hidden data** (not verified at all).
- If we build it, the token must be entered on a page of **our own server** (never in chat), behind a fresh XIVAuth login. We encrypt it with AES-256-GCM, tie it to the XIVAuth user, use it only for that user's requests, let them delete it, and never log it. This matches the MCP spec's "URL mode elicitation for sensitive data" pattern, and it is not token passthrough. It does mean **giving up statelessness**: today we store nothing about Guests (ADR 0003).

**Recommendation:** for now, keep to the Owner's token with caching and the per-Guest rate limits we already have. Ask Tomestone (Discord) two things: whether third parties may collect users' API tokens, and whether a user's own token sees their hidden data. Build Guest tokens only if the answer to the second question is yes, or if the Owner's token keeps hitting its rate limit.

---

## 1. Does Tomestone offer delegated auth?

**No.**

- **The spec has one security scheme.** It is `sanctum`, `type: apiKey`, in the `Authorization` header, "Enter token in format (Bearer <token>)". Every one of the 40 paths uses it, and none declares scopes (`"security":[{"sanctum":[]}]`). There is no `oauth2` or `openIdConnect` scheme. https://tomestone.gg/api-docs?api-docs.json (fetched 2026-12-16, OpenAPI "Tomestone API 1.0.0")
- **There are no OAuth endpoints.** `/oauth/authorize`, `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` all return `404` (probed 2026-12-16).
- **Sanctum is personal tokens, not OAuth.** Laravel's documentation says Sanctum issues API tokens "without the complication of OAuth", like GitHub personal access tokens. Such tokens "typically have a very long expiration time (years), but may be manually revoked by the user anytime". Sanctum *can* give tokens "abilities" (like scopes), but nothing in Tomestone's spec shows that it uses them. https://github.com/laravel/docs/blob/12.x/sanctum.md
- **The official plugin uses a separate "Dalamud access token".** The user generates it on `https://tomestone.gg/profile/account`, under "Dalamud access token", and pastes it into the plugin, which keeps it in plain text in its Dalamud config (`Configuration.DalamudToken`). https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/UI/FirstLaunchUI.cs, https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/Configuration.cs
- **Third parties all use one token on the user's own machine.**
  - ProgressPeeper: "Go to your Tomestone account settings → Create an API Access Token". The token goes into a password-masked field and is saved in the local plugin config. https://github.com/panmagic/ProgressPeeper/blob/main/ProgressPeeper/Plugin.Windows.cs
  - PassportCheckerReborn: `Configuration.TomestoneApiKey`, a local config value. https://github.com/FFXIV-CombatReborn/PassportCheckerReborn/blob/main/PassportCheckerReborn/Integrations/Tomestone/TomestoneService.cs
  - PartyScout: user-supplied credentials, held locally. https://github.com/Matuno/PartyScout/blob/main/PlayerLookups.cs
  - ffxiv-raid-planner is a multi-user web app, yet it uses **one server-wide** `TOMESTONE_API_TOKEN` from its environment and does not collect users' tokens. https://github.com/aaronbcarlisle/ffxiv-raid-planner/blob/main/backend/app/services/tomestone_provider.py
  - ffxiv-portfolio: `TOMESTONE_API_KEY` env var in a build script. https://github.com/Kishkumen32/ffxiv-portfolio/blob/main/scripts/fetch-data.js
  - (Found with `gh api search/code q='tomestone.gg/api'`.) **No project we found collects other people's Tomestone tokens on a server.**
- **Expiry, read-only tokens and revocation UI: unverified.** They would be on the account settings page, which is behind the bot wall.

## 2. What can a personal token do if it leaks?

- **The documented API is read-only.** All 40 documented paths are `GET`: character profile, clears, activity and progression graph, plus game data (encounters, zones, items, actions, …). There is no write path and no account path in the spec. https://tomestone.gg/api-docs?api-docs.json
- **There are undocumented write endpoints.** The plugin `POST`s to `https://tomestone.gg/api/dalamud/update-gear/{name}/{world}` and to similar activity, Triple Triad and orchestrion endpoints, and it `GET`s `/api/dalamud/settings`. All of these use the *Dalamud* token. https://github.com/TomestoneGG/Dalamud.Tomestone/blob/master/Dalamud.Tomestone/API/TomestoneAPI.cs. `/api/dalamud/settings` answers `401 {"message":"Unauthenticated."}` without a token, so it is live (probed 2026-12-16).
- **Unverified: whether an "API Access Token" also works on `/api/dalamud/*`.** The settings page shows two separate token types, which hints that they have different abilities, but we cannot see the server code. If it does work, a leaked token could overwrite that user's claimed characters' gear and activity on Tomestone. It could not change their password or email (no such API exists).
- **Blast radius, then:** at least the ability to read whatever that account can see (including any hidden data of its own), and at worst falsifying that account's character data on Tomestone. It is not a FFXIV or Square Enix credential.

## 3. Does a Guest's token add anything over the Owner's?

- **Public data: nothing.** The Owner's token already reads any character's public profile (verified earlier, see `per-job-gear-and-materia.md`).
- **Hidden data: unverified.** Players can hide parts of their profile. The API then returns `403` with an `error` mentioning "hidden" (PassportCheckerReborn and PartyScout both handle this, links above). The spec says the activity value "is null when activity is hidden". Nothing public says whether the **owner's own token** sees their hidden data. It would be normal Laravel policy design, but it is unproven. Test: a Guest with a hidden section calls the profile with their own token, and we compare with the Owner's token.
- **Rate limits: probably a separate bucket, unverified.** The task's figure is 60 req/min with `x-ratelimit-*` headers. Unauthenticated `401` responses carry no such headers (probed), and the spec does not mention limits. Laravel's default API limiter is `Limit::perMinute(60)->by($request->user()?->id ?: $request->ip())`, which is **per Tomestone user, not per token**. https://github.com/laravel/docs/blob/12.x/routing.md. If Tomestone kept the default, each Guest's token gives a separate 60/min, and several tokens from one account would share a bucket.
- **The token cannot prove character ownership.** The spec has no "who am I" endpoint, so we cannot check that a pasted token belongs to the Guest's XIVAuth-verified Character. Binding happens on our side only.

## 4. Safe pattern, if we build it

**What we have today.** The server is deliberately almost stateless. Access tokens are HS256-signed JWTs (readable by the client). Refresh tokens are `dir`/`A256GCM` JWEs holding XIVAuth's refresh token. Only pending logins and codes live in an in-memory LRU for 10 minutes. "Nothing about Guests is stored or logged." See `src/oauth.ts` (lines 1-10, 82-90, 127-146) and `docs/adr/0003-own-oauth-server-backed-by-xivauth.md`. So Guest tokens need **new persistent storage** (for example SQLite on a Coolify volume). That needs its own ADR.

**MCP spec.**
- **Passthrough is about the MCP client's token.** Token passthrough means forwarding the token *the MCP client gave us* to an upstream API. "The MCP server **MUST NOT** pass through the token it received from the MCP client." Upstream calls must use "a separate token". https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2025-11-25/basic/authorization.mdx (same text in `draft`/`2026-07-28` security-considerations). Background: https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/docs/2026-07-28/tutorials/security/security_best_practices.mdx#token-passthrough. A separate, user-supplied Tomestone token is that "separate token", so it is **allowed**.
- **Elicitation rules.** Servers "MUST NOT use form mode elicitation to request … API keys, access tokens" and "MUST use URL mode" instead. The spec's "URL Mode Elicitation for Sensitive Data" pattern is exactly our case: the user opens our HTTPS page, enters the credential there, and "the server stores credentials securely, bound to the user's identity", so that credentials "never pass through the LLM context, MCP client". The server "MUST NOT transmit credentials obtained through URL mode elicitation to the MCP client", and it "MUST verify the identity of the user who opens the URL" (phishing). The URL must not carry secrets or be pre-authenticated. https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/client/elicitation.mdx (also in 2025-11-25).
  - So **do not** stash the token inside our refresh or access tokens to stay stateless: that would send it to the MCP client, even if encrypted.
  - Whether Claude supports URL-mode elicitation is **unverified**. A plain link that a tool returns ("open https://…/connect/tomestone") gives the same safety, because the token is still typed only into our page.

**Concrete rules** (OWASP sources: Cryptographic Storage https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Cryptographic_Storage_Cheat_Sheet.md, Secrets Management https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Secrets_Management_Cheat_Sheet.md, Logging https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/Logging_Cheat_Sheet.md):

1. **Collect it on our own page.** `/connect/tomestone` on our server, over HTTPS. The page first runs its own XIVAuth login (we have no browser session today), and stores the token against that XIVAuth user id (`xivauth:<id>`, our Identity subject). Never accept the token as a tool argument or in chat. Protect the form with CSRF, send `Cache-Control: no-store`, and test the token with one `GET` before saving it.
2. **Encrypt at rest.** Use AES-256-GCM (OWASP: authenticated modes, "GCM … first preference") with a random 96-bit IV per record. Bind the ciphertext to the user by passing the subject as additional authenticated data, so a row copied to another user will not decrypt. Keep the key in the environment, separate from the database (OWASP "Separation of Keys and Data"). Use either a dedicated `TOMESTONE_TOKEN_KEY` or a HKDF derivation from `AUTH_SECRET` with its own label, matching `deriveKey` in `oauth.ts`. A dedicated key lets us rotate `AUTH_SECRET` without losing tokens. OWASP also notes that env vars can leak through dumps; a secrets manager is better if Coolify offers one.
3. **Store as little as possible** (OWASP "Minimize the Storage of Sensitive Information"). Keep only the subject, the ciphertext, and created and last-used timestamps. Add no other Guest profile data.
4. **Use it only for its owner.** Use it only when the caller's subject matches. Never use it for the Owner or another Guest, and never as a fallback pool. Return hidden data only to the Guest who owns it.
5. **Make it easy to remove.** A "Disconnect Tomestone" button and an MCP tool (`ffxiv_tomestone_disconnect`) delete the row. Delete it automatically when Tomestone answers `401`. Tell users that revoking at Tomestone is the real kill switch (OWASP Secrets Management 2.7: revoke "immediately … upon any suspicion of compromise").
6. **Never log it.** OWASP Logging lists "Access tokens" among data that should not be recorded. Redact the `Authorization` header in any error or HTTP logging, and never echo the token back in a page or a tool result.
7. **Respect Tomestone's rate limits.** Read `x-ratelimit-*` and back off on `429`. Keep the cache so a Guest's token is not burned on repeat calls.

## 5. Terms

- Nothing public found. The plugin repo has no terms or API policy. Tomestone's `/terms`, `/privacy` and related pages are behind the bot wall or return 404 (see `per-job-gear-and-materia.md`). A web search for Tomestone API terms returned nothing relevant (2026-12-16). **Unverified either way.**
- robots.txt allows `use=reference` and forbids AI training (https://tomestone.gg/robots.txt). That governs crawling, not user-authorised API calls, but it shows Tomestone cares how AI tools use its data. **Ask before shipping.**

## Open questions

1. Does a user's own token see their hidden sections? (Decides whether the feature has any value.)
2. Is Tomestone's API rate limit per user or per token, and is it 60/min for everyone?
3. Do "API Access Tokens" have restricted abilities, or do they also work on `/api/dalamud/*` write endpoints?
4. Can tokens be set to expire, and can a user list and revoke them? (Account page, behind the bot wall.)
5. Does Tomestone allow a third-party server to collect and store users' API tokens? Would they offer OAuth instead?
6. Does Claude support MCP URL-mode elicitation, or do we just return a link?
7. Where would persistent storage live on Coolify (volume, backups), and do the backups then hold ciphertext we must protect too?
