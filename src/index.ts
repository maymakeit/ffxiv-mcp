#!/usr/bin/env node
/**
 * ffxiv-mcp-server. stdio by default; Streamable HTTP with our own XIVAuth-backed OAuth (ADR 0003) when TRANSPORT=http.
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
import { loadConfig } from "./config.js";
import { healthBody } from "./health.js";
import { identityFrom } from "./identity.js";
import { CALLBACK_PATH, createAuthServer } from "./oauth.js";
import { createServer, createSources, SERVER_NAME, SERVER_VERSION } from "./server.js";
import { createXivAuth } from "./xivauth.js";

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
  if (config.authMode === "xivauth" && config.xivauth) {
    const xa = config.xivauth;
    const xivauth = createXivAuth({
      baseUrl: xa.baseUrl,
      clientId: xa.clientId,
      clientSecret: xa.clientSecret,
      redirectUri: new URL(CALLBACK_PATH, config.publicUrl.origin).toString(),
      scopes: xa.scopes,
      userAgent: config.userAgent
    });
    const auth = createAuthServer(config, xivauth);
    app.use(mcpAuthMetadataRouter({ oauthMetadata: auth.metadata, resourceServerUrl: config.publicUrl, resourceName: "FFXIV MCP" }));
    app.use(auth.router);
    guards.push(
      requireBearerAuth({
        verifier: auth.verifier,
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
