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
The person who runs this server and has unlimited use of it.
_Avoid_: Admin, me

**Main**:
The Owner's default Character, used when a request says "my" without naming one.
_Avoid_: Primary, default character

**Alt**:
Any of the Owner's other Characters, used only when named.

**Guest**:
Anyone other than the Owner who signs in to use the server; subject to rate limits.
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
An external service the server reads from: FFXIV Collect, XIVAPI, Universalis or the Lodestone.
_Avoid_: Provider, backend
