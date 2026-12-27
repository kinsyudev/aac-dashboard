import assert from "node:assert/strict";
import test from "node:test";

import { buildCraftIndex, buildItemIndex, toGameCraft } from "./game-data";

void test("item index sorts by category then name and groups names", () => {
  const index = buildItemIndex([
    {
      id: 2,
      name: "Stone Brick",
      category: "Stone",
      level: 1,
      icon: "b.png",
      over_icon: null,
      impl_id: 0,
      grade: 0,
    },
    {
      id: 1,
      name: "Acid Vessel",
      category: "Stone",
      level: 1,
      icon: "a.png",
      over_icon: null,
      impl_id: 0,
      grade: 0,
    },
    {
      id: 3,
      name: "stone brick",
      category: "Material",
      level: 1,
      icon: null,
      over_icon: null,
      impl_id: 0,
      grade: 0,
    },
  ]);

  assert.deepEqual(
    index.all.map((item) => item.id),
    [3, 1, 2],
  );
  assert.equal(index.byId.get(1)?.icon, "a.png");
  assert.deepEqual(
    index.byName.get("stone brick")?.map((item) => item.id),
    [3, 2],
  );
});

void test("craft index adds custom recipes and groups by primary product", () => {
  const index = buildCraftIndex([
    { id: 5346, name: "Stone Brick", primary_product_id: 8343, labor: 50 },
    { id: 115, name: "Stone Brick 2", primary_product_id: 8343, labor: 10 },
  ]);

  assert.deepEqual(
    index.byPrimaryProductId.get(8343)?.map((craft) => craft.id),
    [5346, 115],
  );
  assert.equal(index.byPrimaryProductId.get(43131)?.[0]?.id, 990_000_001);
  assert.equal(index.byId.get(990_000_002)?.primaryProductId, 43130);
});

void test("craft detail maps to our shape", () => {
  const craft = toGameCraft({
    id: 5346,
    name: "Stone Brick: Mass Production",
    labor: 50,
    cast_delay_ms: 10000,
    primary_product_id: 8343,
    products: [
      {
        item_id: 8343,
        amount: 10,
        rate: 100,
        name: "Stone Brick",
        icon: "icon_item_0283.png",
        over_icon: null,
      },
    ],
    materials: [
      {
        item_id: 8008,
        amount: 30,
        name: "Raw Stone",
        icon: "icon_item_0047.png",
        over_icon: null,
      },
    ],
  });

  assert.equal(craft.castDelayMs, 10000);
  assert.deepEqual(craft.materials[0], {
    itemId: 8008,
    amount: 30,
    name: "Raw Stone",
    icon: "icon_item_0047.png",
    overIcon: null,
  });
  assert.equal(craft.products[0]?.rate, 100);
});
