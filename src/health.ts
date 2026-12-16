/** Body of GET /healthz. The deploy workflow polls `commit` to know when a new build is live. */
import type { Config } from "./config.js";
import { SERVER_NAME, SERVER_VERSION } from "./server.js";

export function healthBody(config: Pick<Config, "commit">) {
  return { ok: true, name: SERVER_NAME, version: SERVER_VERSION, commit: config.commit };
}
