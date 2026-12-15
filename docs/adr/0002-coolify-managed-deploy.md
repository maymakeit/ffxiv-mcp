# Deploy as a Coolify application built from GitHub

The homelab runs every service as a Coolify resource except Authelia (the rule was reversed on 2026-12-15, the same day this server was built). This server is a Coolify *Application* built from this repository's Dockerfile rather than a Docker Compose *Service* like the others, because it has no bind mounts or sidecars and Coolify can then build straight from GitHub instead of from an image built by hand.

## Consequences

- The route and TLS come from Coolify's domain settings for the app; no file-provider YAML.
- Push-to-deploy needs GitHub's webhook to reach Coolify, which sits behind Authelia, so until a webhook path is opened deploys are a click (or API call) in Coolify.
