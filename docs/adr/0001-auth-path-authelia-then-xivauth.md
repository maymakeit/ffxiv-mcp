# Auth: Authelia tokens now, our own XIVAuth-backed OAuth server later

The server is reachable from the internet, so every call needs an identity: there is no anonymous access, because rate limits need someone to hang on and the Sources we call ask for polite, non-commercial use. The end state is XIVAuth only: the server becomes its own small OAuth authorization server, Guests sign in with XIVAuth and are rate-limited, and the Owner is recognised because XIVAuth verifies they own the Main. We cannot get there by pointing MCP clients at XIVAuth directly (its tokens would carry no tier, and an MCP resource advertises a single authorization server), and Authelia cannot federate to XIVAuth, so a broker of our own is unavoidable.

For v1 the server is only an OAuth resource server that verifies Authelia-issued JWTs, exactly like vault-mcp, and every verified caller is the Owner. Tools never see tokens: they receive an Identity (subject, tier, Characters), and a per-Identity rate limiter already sits in front of them, so swapping Authelia for the XIVAuth broker changes only the auth module.

## Consequences

- Authelia is a stopgap and will be removed, not kept alongside XIVAuth.
- XIVAuth's developer agreement forbids tracking users: the broker may keep a user's verified Lodestone IDs only to serve that user.

## Status

The XIVAuth end state is built: see [ADR 0003](0003-own-oauth-server-backed-by-xivauth.md). Authelia verification has been removed from the code.
