/**
 * Who is calling. Tools only ever see an Identity, never a token (ADR 0001), so
 * replacing Authelia with the XIVAuth broker later only changes auth.ts.
 */
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";

export type Tier = "owner" | "guest";

export interface Identity {
  /** Stable subject, e.g. the token's `sub`. */
  subject: string;
  tier: Tier;
  /** The caller's own Characters by Lodestone ID; the first one is their Main. */
  lodestoneIds: string[];
}

/** v1: everyone Authelia lets in is the Owner. Stdio (no token) is the local Owner. */
export function identityFrom(authInfo: AuthInfo | undefined, config: Config): Identity {
  const sub = typeof authInfo?.extra?.sub === "string" ? authInfo.extra.sub : authInfo?.clientId;
  return {
    subject: sub ?? "local",
    tier: "owner",
    lodestoneIds: config.ownerLodestoneIds
  };
}
