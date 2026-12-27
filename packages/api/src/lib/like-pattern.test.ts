import assert from "node:assert/strict";
import test from "node:test";

import { likePatternToRegExp } from "./like-pattern";

void test("LIKE patterns match the way Postgres LIKE does", () => {
  const ayanad = likePatternToRegExp("Ayanad % Mana Seal");
  assert.ok(ayanad.test("Ayanad Plate Small Mana Seal"));
  assert.ok(!ayanad.test("ayanad Plate Small Mana Seal"));
  assert.ok(!ayanad.test("Ayanad Plate Small Mana Seal x2"));

  assert.ok(
    likePatternToRegExp("Sealed Delphinad Bow").test("Sealed Delphinad Bow"),
  );
  assert.ok(likePatternToRegExp("B_w").test("Bow"));
  assert.ok(!likePatternToRegExp("Bow (1)").test("Bow 1"));
});
