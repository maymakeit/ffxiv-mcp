# Our own OAuth server, with login through XIVAuth

_Supersedes the Authelia part of [ADR 0001](0001-auth-path-authelia-then-xivauth.md)._

The server is now its own small OAuth 2.1 authorization server for MCP clients, and sends users to XIVAuth to log in. MCP clients find it through the protected-resource metadata, register themselves (dynamic client registration), and use authorization code with PKCE. On the way back from XIVAuth we read the user's verified Characters and decide the tier: verified ownership of the Owner's Main makes the **Owner**, anyone else is a **Guest**. Authelia is no longer involved.

It is nearly stateless so a redeploy signs nobody out: a registered client's `client_id` is a signed copy of its redirect URIs, access tokens are signed JWTs carrying the Identity (subject, tier, Lodestone IDs), and refresh tokens are encrypted JWTs holding XIVAuth's refresh token. Only logins in flight and unused codes live in memory, for at most ten minutes. Every key is derived from one `AUTH_SECRET`.

A refresh goes back to XIVAuth and re-reads the Characters, so revoking the app at XIVAuth, or losing verification of the Main, takes effect within an access token's lifetime (one hour).

Registration only accepts redirect URIs on an allowlist (`REDIRECT_HOSTS`: claude.ai, claude.com and loopback by default). With open registration and no consent screen of our own, that allowlist is what stops someone registering their own redirect and phishing a login.

## XIVAuth facts (read from its source, github.com/XIVAuth/XIVAuth, 2026-12-15)

- Doorkeeper. Authorize `https://xivauth.net/oauth/authorize`, token `https://xivauth.net/oauth/token`, no discovery document.
- PKCE is **forced**, S256 only. Grant flows: authorization_code, client_credentials, device_code.
- Access tokens last Doorkeeper's default two hours. Refresh tokens are issued only with the `refresh` scope.
- `GET /api/v1/user` (scope `user`): `id`, `display_name`, `verified_characters`, …
- `GET /api/v1/characters` (scope `character` or `character:all`): an array of `{ persistent_key, lodestone_id, name, home_world, data_center, avatar_url, portrait_url, created_at, verified_at, updated_at }`. Without `character:manage` **only verified Characters are returned**; with `character` the user picks which ones to share at consent, with `character:all` all of them. We still drop any entry marked unverified.
- Developer agreement (xivauth.net/legal/devagreement): no tracking or profiling users, cache where possible, no bots/cheats, no high-risk apps.

## Consequences

- `AUTH_SECRET`, `XIVAUTH_CLIENT_ID` and `XIVAUTH_CLIENT_SECRET` are required over HTTP. Changing `AUTH_SECRET` signs everyone out and invalidates registered clients (they re-register).
- A Guest's verified Lodestone IDs exist only inside their own tokens. Nothing about Guests is stored or logged.
- Refresh tokens can't be revoked on our side; XIVAuth's rotation and the re-check on refresh are the control.
- MCP clients other than Claude need their redirect host added to `REDIRECT_HOSTS`.
