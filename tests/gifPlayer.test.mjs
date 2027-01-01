import { test } from "node:test";
import assert from "node:assert/strict";
import { createGifPlayer } from "../src/gifPlayer.js";

// Rewriting a button's label between mouse-down and mouse-up loses the click.
test("the button's label is only written when it changes", () => {
  const frames = [];
  globalThis.requestAnimationFrame = (cb) => frames.push(cb);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.ImageData = class {};
  const element = () => Object.assign(new EventTarget(), {
    classList: { add() {}, remove() {} }, getContext: () => ({ putImageData() {} }),
  });
  let writes = 0;
  let text = "";
  const button = Object.defineProperty(element(), "textContent", {
    get: () => text, set: (value) => { writes++; text = value; },
  });
  const player = createGifPlayer({ canvas: element(), bar: element(), button, slider: element(), label: element() });
  const pixel = [2, 2, 0x44, 0x01, 0];
  const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, ...pixel];
  assert.ok(player.show(new Uint8Array([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...frame, ...frame, 0x3b])));
  for (let now = 16; now < 200; now += 16) frames.at(-1)(now);
  assert.equal(writes, 1);
  player.toggle();
  frames.at(-1)(220);
  assert.deepEqual([writes, text], [2, "Play"]);
});
