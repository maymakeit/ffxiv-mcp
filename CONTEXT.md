# FFXIV MCP

An MCP server that lets an AI assistant look up Final Fantasy XIV game data, collection progress and market prices from community data sources.

## Language

### Players and characters

**Character**:
A player character in FFXIV, identified by its Lodestone ID.
_Avoid_: Player, toon

**Lodestone ID**:
The numeric ID of a Character on Square Enix's Lodestone site; the key every source uses for a Character.
_Avoid_: Character ID, player ID

**Owner**:
The person who runs this server and has unlimited use of it. Recognised because XIVAuth has verified that they own the Owner's Main.
_Avoid_: Admin, me

**Main**:
A caller's default Character, used when a request says "my" without naming one. The Owner's is configured; a Guest's is the first Character XIVAuth has verified for them.
_Avoid_: Primary, default character

**Verified Character**:
A Character that XIVAuth has confirmed belongs to the signed-in user. Unverified Characters are never trusted.

**Main Job**:
The Job a Character is usually played on, used when a gear request names no Job. Not every Character has one.
_Avoid_: Main (that is the Character)

**Alt**:
Any of the Owner's other Characters, used only when named.

**Guest**:
Anyone other than the Owner who signs in with XIVAuth; rate-limited per Guest. Only their verified Characters are known, and only for their own session.
_Avoid_: Stranger, public user

### Collections

**Collection**:
A category of things a Character can obtain and track, such as mounts, minions or achievements.
_Avoid_: Category, list

**Collectible**:
One obtainable entry in a Collection, such as a single mount.
_Avoid_: Item (an Item is a game inventory object)

**Owned / Missing**:
Whether a Character has obtained a given Collectible.

### Game data

**Item**:
An inventory object from the game's data, identified by its item ID.

**Sheet**:
A table of the game's client data (Item, Action, Quest…), addressed by sheet name and row ID.

### Gear

**Job**:
A combat, crafting or gathering role a Character levels, such as Pictomancer or Warrior.
_Avoid_: Class (only for the low-level forms of a Job), role

**Gearset**:
The Items a Character has equipped for one Job, with their Materia. One per Job.
_Avoid_: Loadout, build. (The game's own gearset slots can hold several per Job; if those ever matter, such as for an in-game server, this term must be split.)

**Materia**:
A stat-boosting stone melded into an Item, shown as a stat and value such as CRIT+54.
_Avoid_: Meld (the act, not the stone)

### Market

**World**:
A single game server, such as Phoenix.
_Avoid_: Server, realm

**Data Center**:
A group of Worlds that share a market board, such as Light.

**Region**:
A group of Data Centers, such as Europe.

### Sources

**Source**:
An external service the server reads from: FFXIV Collect, XIVAPI, Universalis, Tomestone or the Lodestone.
_Avoid_: Provider, backend
