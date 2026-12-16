import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shapeRecipe, type SearchPage } from "../src/sources/xivapi.js";
import { cheapestPrice, priceRecipe, recipeMarkdown } from "../src/tools/recipe.js";

const page = JSON.parse(readFileSync(new URL("./fixtures/xivapi-recipe-search.json", import.meta.url), "utf8")) as SearchPage;
const tincture = shapeRecipe(page.results[0]!);

test("shapeRecipe keeps job, level, yield, master book and only the real ingredients", () => {
  assert.deepEqual(tincture, {
    recipeId: 35585,
    item: { id: 39727, name: "Grade 8 Tincture of Strength" },
    job: "Alchemy",
    level: 90,
    stars: 4,
    yield: 3,
    canHq: true,
    masterBook: "Master Alchemist X",
    ingredients: [
      { itemId: 39716, name: "Alche-mist", amount: 1 },
      { itemId: 36227, name: "Grade 5 Strength Alkahest", amount: 1 },
      { itemId: 38936, name: "Earthbreak Aethersand", amount: 1 },
      { itemId: 19, name: "Water Cluster", amount: 3 },
      { itemId: 18, name: "Lightning Cluster", amount: 3 }
    ]
  });
});

test("cheapestPrice takes the lower of NQ and HQ, ignoring zeroes", () => {
  assert.equal(cheapestPrice({ minPriceNQ: 120, minPriceHQ: 100 }), 100);
  assert.equal(cheapestPrice({ minPriceNQ: 120, minPriceHQ: 0 }), 120);
  assert.equal(cheapestPrice({ minPriceNQ: 0, minPriceHQ: 0 }), undefined);
});

test("priceRecipe adds a cost per ingredient and a total, and names what has no price", () => {
  const prices = new Map([[39716, 1000], [36227, 500], [19, 10], [18, 20]]);
  const priced = priceRecipe(tincture, prices);
  assert.deepEqual(priced.ingredients[0], { itemId: 39716, name: "Alche-mist", amount: 1, unitPrice: 1000, cost: 1000 });
  assert.deepEqual(priced.ingredients[3], { itemId: 19, name: "Water Cluster", amount: 3, unitPrice: 10, cost: 30 });
  assert.equal(priced.total, 1590);
  assert.equal(priced.totalPerItem, 530);
  assert.deepEqual(priced.unpriced, ["Earthbreak Aethersand"]);
});

test("recipeMarkdown shows a price column only when priced", () => {
  const plain = recipeMarkdown([tincture]);
  assert.match(plain, /Alchemy Lv\. 90 ★★★★/);
  assert.match(plain, /Master Alchemist X/);
  assert.doesNotMatch(plain, /gil/);
  const priced = recipeMarkdown([priceRecipe(tincture, new Map([[39716, 1000]]))], "Light");
  assert.match(priced, /1,000 gil/);
  assert.match(priced, /No price on Light/);
});
