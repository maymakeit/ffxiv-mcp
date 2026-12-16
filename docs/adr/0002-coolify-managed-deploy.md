# Deploy as a Coolify application built from GitHub

The homelab runs every service as a Coolify resource except Authelia (the rule was reversed on 2026-12-15, the same day this server was built). This server is a Coolify *Application* built from this repository's Dockerfile rather than a Docker Compose *Service* like the others, because it has no bind mounts or sidecars and Coolify can then build straight from GitHub instead of from an image built by hand.

## Consequences

- The route and TLS come from Coolify's domain settings for the app; no file-provider YAML.
- Push-to-deploy goes through GitHub Actions, not Coolify's GitHub webhook: the webhook would deploy every push whether or not CI passed. After CI passes on `main`, the workflow calls Coolify's deploy API for this app. Coolify sits behind Authelia, so only that deploy API path is let past it, guarded by a Coolify API token kept in the homelab secrets and in the repo's Actions secrets (issues #5, #10). Until that route and its secrets exist, the deploy job skips with a warning and deploys stay a click in Coolify.
