/**
 * Who is calling. Tools only ever see an Identity, never a token (ADR 0001): the auth side
 * (oauth.ts) turns an XIVAuth login into one, and puts it in the token it issues.
 */
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Config } from "./config.js";

export type Tier = "owner" | "guest";

export interface Identity {
  /** Stable subject: "xivauth:<user id>", or "local" on stdio. */
  subject: string;
  tier: Tier;
  /** The caller's own Characters by Lodestone ID; the first one is their Main. */
  lodestoneIds: string[];
}

/**
 * Tiering. Whoever XIVAuth has verified as owning the Owner's Main is the Owner, and gets the
 * configured Main and Alts. Everyone else is a Guest with their own verified Characters.
 */
export function identityForAccount(userId: string, verifiedLodestoneIds: string[], config: Config): Identity {
  const ownerMain = config.ownerLodestoneIds[0];
  if (ownerMain && verifiedLodestoneIds.includes(ownerMain)) {
    return { subject: `xivauth:${userId}`, tier: "owner", lodestoneIds: config.ownerLodestoneIds };
  }
  return { subject: `xivauth:${userId}`, tier: "guest", lodestoneIds: verifiedLodestoneIds };
}

/** From a verified token (see oauth.ts). No token means stdio or AUTH_MODE=none on localhost: the local Owner. */
export function identityFrom(authInfo: AuthInfo | undefined, config: Config): Identity {
  const extra = authInfo?.extra;
  if (!extra) return { subject: "local", tier: "owner", lodestoneIds: config.ownerLodestoneIds };
  const tier = extra.tier === "owner" ? "owner" : "guest";
  const ids = Array.isArray(extra.lodestoneIds) ? extra.lodestoneIds.map(String) : [];
  return {
    subject: String(extra.sub),
    tier,
    // The Owner's Characters always come from config, so changing OWNER_LODESTONE_IDS takes effect at once.
    lodestoneIds: tier === "owner" ? config.ownerLodestoneIds : ids
  };
}
