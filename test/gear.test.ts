import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gearMarkdown } from "../src/tools/character.js";
import { averageItemLevel, jobOf, parseCharacterPage, parseGearTooltip } from "../src/sources/lodestone.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("parseCharacterPage reads name, World, level and filled slots", () => {
  assert.deepEqual(parseCharacterPage(fixture("lodestone-character.html")), {
    name: "Tudi Fruity",
    world: "Omega",
    dataCenter: "Chaos",
    level: 100,
    slots: [0, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13]
  });
});

test("parseCharacterPage refuses a page without a Character", () => {
  assert.throws(() => parseCharacterPage("<html><body>Not found</body></html>"), /no Character/);
});

test("parseGearTooltip reads item, item level, glamour and dyes", () => {
  assert.deepEqual(parseGearTooltip(fixture("lodestone-tooltip-head.html")), {
    name: "Vana'dielian Coronet of Fending",
    category: "Head",
    itemLevel: 780,
    glamour: "Tamamo Headband",
    dyes: ["Pastel Pink"],
    materia: []
  });
});

test("parseGearTooltip reads each melded Materia's name, stat and value", () => {
  const piece = parseGearTooltip(fixture("lodestone-tooltip-materia.html"));
  assert.equal(piece.itemLevel, 790);
  assert.deepEqual(piece.materia, [
    { name: "Heavens' Eye Materia XII", stat: "Direct Hit Rate", value: 54 },
    { name: "Savage Might Materia XII", stat: "Determination", value: 54 }
  ]);
});

const tooltipWithMateria = (sockets: string) =>
  `<h2 class="db-tooltip__item__name">Test Item</h2><ul class="db-tooltip__materia">${sockets}</ul>`;

test("parseGearTooltip keeps a Materia's name when it has no stat line", () => {
  const piece = parseGearTooltip(
    tooltipWithMateria(`<li class="clearfix db-tooltip__materia__normal"><div class="socket materia12"></div><div class="db-tooltip__materia__txt">Heavens&#39; Eye Materia XII</div></li>`)
  );
  assert.deepEqual(piece.materia, [{ name: "Heavens' Eye Materia XII" }]);
});

test("parseGearTooltip keeps an unreadable stat line as the stat, without a value", () => {
  const piece = parseGearTooltip(
    tooltipWithMateria(`<li class="clearfix"><div class="db-tooltip__materia__txt">Odd Materia<br><span class="db-tooltip__materia__txt--base">Something new</span></div></li>`)
  );
  assert.deepEqual(piece.materia, [{ name: "Odd Materia", stat: "Something new" }]);
});

test("parseGearTooltip skips empty sockets", () => {
  const empty = `<li class="clearfix db-tooltip__materia__normal"><div class="socket">&nbsp;</div></li>`;
  assert.deepEqual(parseGearTooltip(tooltipWithMateria(empty + empty)).materia, []);
});

test("the gear table shows each Materia with its stat and value", () => {
  const md = gearMarkdown({
    lodestoneId: "1",
    name: "Tudi Fruity",
    world: "Omega",
    dataCenter: "Chaos",
    slots: [3],
    gear: [{ slot: 3, slotName: "Body", ...parseGearTooltip(fixture("lodestone-tooltip-materia.html")) }]
  });
  assert.match(md, /\| Heavens' Eye Materia XII \(Direct Hit Rate \+54\), Savage Might Materia XII \(Determination \+54\) \|/);
  const bare = gearMarkdown({
    lodestoneId: "1",
    name: "Tudi Fruity",
    world: "Omega",
    dataCenter: "",
    slots: [3],
    gear: [{ slot: 3, slotName: "Body", name: "Test Item", category: "Body", dyes: [], materia: [{ name: "Odd Materia" }] }]
  });
  assert.match(bare, /\| Odd Materia \|/);
});

test("the soul crystal names the job, else the weapon names the class", () => {
  const weapon = { slot: 0, ...parseGearTooltip(fixture("lodestone-tooltip-weapon.html")) };
  const soul = { slot: 13, ...parseGearTooltip(fixture("lodestone-tooltip-soul.html")) };
  assert.equal(jobOf([weapon, soul]), "Warrior");
  assert.equal(jobOf([weapon]), "Marauder");
  assert.equal(jobOf([]), undefined);
});

test("average item level counts a two-handed weapon twice and skips the soul crystal", () => {
  const armour = [2, 3, 4, 6, 7, 8, 9, 10, 11, 12].map((slot) => ({ slot, itemLevel: 780 }));
  assert.equal(averageItemLevel([{ slot: 0, itemLevel: 792 }, ...armour, { slot: 13, itemLevel: 30 }]), 782);
  assert.equal(averageItemLevel([{ slot: 0, itemLevel: 792 }, { slot: 1, itemLevel: 780 }, ...armour]), 781);
  assert.equal(averageItemLevel(armour), undefined);
});
