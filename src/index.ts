#!/usr/bin/env node
/**
 * ffxiv-mcp-server. stdio by default; Streamable HTTP with OAuth (Authelia, ADR 0001) when TRANSPORT=http.
 */
import {
  createMcpExpressApp,
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthMetadataRouter,
  requireBearerAuth
} from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { RequestHandler } from "express";
import { createVerifier, loadAuthServerMetadata } from "./auth.js";
import { loadConfig } from "./config.js";
import { healthBody } from "./health.js";
import { identityFrom } from "./identity.js";
import { createServer, createSources, SERVER_NAME, SERVER_VERSION } from "./server.js";

const config = loadConfig();
const sources = createSources(config);

if (config.transport === "stdio") {
  serveStdio(() => createServer(config, sources, identityFrom(undefined, config)));
  console.error(`${SERVER_NAME} ${SERVER_VERSION} running on stdio`);
} else {
  const handler = createMcpHandler(({ authInfo }) => createServer(config, sources, identityFrom(authInfo, config)));
  const nodeHandler = toNodeHandler(handler);
  const app = createMcpExpressApp({ host: config.host, allowedHosts: [...config.allowedHosts, "localhost", "127.0.0.1"] });
  app.set("trust proxy", true);

  app.get("/healthz", (_req, res) => {
    res.json(healthBody(config));
  });

  const mcpPath = config.publicUrl.pathname;
  const guards: RequestHandler[] = [];
  if (config.authMode === "oidc") {
    const metadata = await loadAuthServerMetadata(config);
    app.use(mcpAuthMetadataRouter({ oauthMetadata: metadata, resourceServerUrl: config.publicUrl, resourceName: "FFXIV MCP" }));
    guards.push(
      requireBearerAuth({
        verifier: createVerifier(config, metadata),
        expectedResource: config.publicUrl,
        resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(config.publicUrl)
      })
    );
  }
  app.all(mcpPath, ...guards, (req, res) => void nodeHandler(req, res, req.body));

  app.listen(config.port, config.host, () => {
    console.error(`${SERVER_NAME} ${SERVER_VERSION} on http://${config.host}:${config.port}${mcpPath} (auth: ${config.authMode}, public URL ${config.publicUrl})`);
  });
}
