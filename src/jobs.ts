/**
 * Job names. Tomestone's `?job=` only understands the capitalised English name ("Warrior"), so
 * every Job a request or the config names is turned into that form here.
 */

/** English Job (and Class) names by their in-game abbreviation. */
export const JOBS: Record<string, string> = {
  PLD: "Paladin",
  WAR: "Warrior",
  DRK: "Dark Knight",
  GNB: "Gunbreaker",
  WHM: "White Mage",
  SCH: "Scholar",
  AST: "Astrologian",
  SGE: "Sage",
  MNK: "Monk",
  DRG: "Dragoon",
  NIN: "Ninja",
  SAM: "Samurai",
  RPR: "Reaper",
  VPR: "Viper",
  BRD: "Bard",
  MCH: "Machinist",
  DNC: "Dancer",
  BLM: "Black Mage",
  SMN: "Summoner",
  RDM: "Red Mage",
  PCT: "Pictomancer",
  BLU: "Blue Mage",
  CRP: "Carpenter",
  BSM: "Blacksmith",
  ARM: "Armorer",
  GSM: "Goldsmith",
  LTW: "Leatherworker",
  WVR: "Weaver",
  ALC: "Alchemist",
  CUL: "Culinarian",
  MIN: "Miner",
  BTN: "Botanist",
  FSH: "Fisher",
  GLA: "Gladiator",
  MRD: "Marauder",
  CNJ: "Conjurer",
  PGL: "Pugilist",
  LNC: "Lancer",
  ROG: "Rogue",
  ARC: "Archer",
  THM: "Thaumaturge",
  ACN: "Arcanist"
};

const byName = new Map(Object.values(JOBS).map((name) => [name.toLowerCase(), name]));

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/** The Job's English name if we know it, from its name or abbreviation in any case; else undefined. */
export function knownJob(input: string): string | undefined {
  const s = squash(input);
  return JOBS[s.toUpperCase()] ?? byName.get(s.toLowerCase());
}

/**
 * The capitalised English name to ask Tomestone for. A Job we don't list (a new one, say) is
 * title-cased and passed on: Tomestone's answer is checked against it anyway.
 */
export function normaliseJob(input: string): string {
  return knownJob(input) ?? squash(input).toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

export function sameJob(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && normaliseJob(a) === normaliseJob(b);
}
