import assert from "node:assert/strict";
import test from "node:test";
import { keepChoice } from "./keep-choice.ts";

const list = [{ id: "a" }, { id: "b" }];

test("the first item is filled in only when nothing was chosen yet", () => {
  assert.equal(keepChoice("", list), "a");
  assert.equal(keepChoice("b", list), "b", "coming back to the page keeps the choice");
  assert.equal(keepChoice("", []), "");
});

test("a choice that is gone has to be made again, not replaced by another item", () => {
  assert.equal(keepChoice("closed", list), "");
});
