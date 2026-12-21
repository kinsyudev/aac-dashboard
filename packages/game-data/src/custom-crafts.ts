import type { GameCraft } from "./game-data";

// Recipes that aa-classic.com doesn't list. Their IDs sit far above the
// upstream range so they never collide with a real Recipe.
export const CUSTOM_CRAFTS: readonly Omit<GameCraft, "proficiency">[] = [
  {
    id: 990_000_001,
    name: "Complete Cursed Armor",
    labor: 1500,
    castDelayMs: 0,
    primaryProductId: 43131,
    products: [
      {
        itemId: 43131,
        amount: 1,
        rate: 100,
        name: "Complete Cursed Armor",
        icon: "icon_item_3888.png",
        overIcon: null,
      },
    ],
    materials: [
      {
        itemId: 43128,
        amount: 200,
        name: "Cursed Armor Scrap",
        icon: "icon_item_3864.png",
        overIcon: null,
      },
    ],
  },
  {
    id: 990_000_002,
    name: "Acid Vessel",
    labor: 1500,
    castDelayMs: 0,
    primaryProductId: 43130,
    products: [
      {
        itemId: 43130,
        amount: 1,
        rate: 100,
        name: "Acid Vessel",
        icon: "icon_item_3863.png",
        overIcon: null,
      },
    ],
    materials: [
      {
        itemId: 43129,
        amount: 200,
        name: "Acid Gobbet",
        icon: "icon_item_3887.png",
        overIcon: null,
      },
    ],
  },
];
