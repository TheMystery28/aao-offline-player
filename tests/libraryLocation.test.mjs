import { test } from "node:test";
import assert from "node:assert/strict";
import { offerChoices, describeOffer, fallbackNotice } from "../src/libraryLocationModel.js";

const offer = { path: "/old/engine", cases: 3, can_move: true, resume: false, move_files: false, from_offer: true };
const ids = (o) => offerChoices(o).map((c) => c.id);

test("a found library can be copied, moved or dismissed", () => {
  assert.deepEqual(ids(offer), ["copy", "move", "dismiss"]);
});

test("a read-only library cannot be moved", () => {
  assert.deepEqual(ids({ ...offer, can_move: false }), ["copy", "dismiss"]);
});

test("an unfinished import is finished the way it started", () => {
  const [finish] = offerChoices({ ...offer, resume: true, move_files: true });
  assert.equal(finish.id, "move");
  assert.deepEqual(ids({ ...offer, resume: true, move_files: true }), ["move", "dismiss"]);
});

test("the offer names the folder and counts its cases", () => {
  assert.match(describeOffer(offer), /3 cases.*\/old\/engine/);
  assert.match(describeOffer({ ...offer, cases: 1 }), /1 case /);
  assert.match(describeOffer({ ...offer, cases: 0 }), /A library/);
  assert.match(describeOffer({ ...offer, resume: true }), /did not finish/);
});

test("the fallback notice appears only when the portable folder was unusable", () => {
  assert.equal(fallbackNotice({ profile_fallback: false, data_dir: "/x" }), null);
  assert.match(fallbackNotice({ profile_fallback: true, data_dir: "/x" }), /read-only.*\/x/);
});
