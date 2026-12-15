# Deploy as a Coolify app built from GitHub (an exception to the homelab rule)

The homelab rule is that services run as standalone `docker compose` stacks under `/root/<name>/` with fixed container names, not as Coolify resources. That rule exists for two reasons: hand-written Traefik routes need a stable container address, and services that guard Coolify (Authelia) must survive Coolify breaking. Neither applies here: ffxiv-mcp guards nothing, stores nothing, and Coolify routes it through its own generated labels. So it is a Coolify application built from this repository's Dockerfile, redeployed on every push to `main`, which gives push-to-deploy without a hand-written script.

## Consequences

- The route, TLS and rate-limit middleware live in Coolify's settings for the app, not in `/data/coolify/proxy/dynamic/`.
- If Coolify is down, this server can't be redeployed (it keeps running).
