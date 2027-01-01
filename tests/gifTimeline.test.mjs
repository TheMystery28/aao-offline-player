import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeGif, createTimeline } from "../src/gifTimeline.js";

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
// A 1x1 animation with a black and white palette, one frame per [colour, delay].
const pixel = { black: [2, 2, 0x44, 0x01, 0], white: [2, 2, 0x4c, 0x01, 0] };
const gif = (...frames) => new Uint8Array([
  ...ascii("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
  ...frames.flatMap(([colour, delay]) => [0x21, 0xf9, 4, 0, delay, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, ...pixel[colour]]),
  0x3b,
]);

test("every frame is a whole picture with its delay in milliseconds", () => {
  const { width, height, frames } = decodeGif(gif(["black", 25], ["white", 0]));
  assert.deepEqual([width, height], [1, 1]);
  assert.deepEqual(frames.map((f) => [...f.pixels]), [[0, 0, 0, 255], [255, 255, 255, 255]]);
  // A missing delay gets the browsers' floor.
  assert.deepEqual(frames.map((f) => f.delay), [250, 100]);
});

const timeline = () => createTimeline([{ delay: 100 }, { delay: 300 }, { delay: 100 }]);

test("playing moves through the frames and loops", () => {
  const t = timeline();
  assert.deepEqual([t.duration, t.playing, t.index, t.time], [500, true, 0, 0]);
  t.advance(150);
  assert.equal(t.index, 1);
  t.advance(400);
  assert.deepEqual([t.index, t.time], [0, 50]);
});

test("pausing holds the position", () => {
  const t = timeline();
  t.toggle();
  t.advance(250);
  assert.deepEqual([t.playing, t.time], [false, 0]);
});

test("seeking and stepping land on frames", () => {
  const t = timeline();
  t.seek(399);
  assert.equal(t.index, 1);
  t.seek(9999);
  assert.equal(t.index, 2);
  t.step(1);
  assert.deepEqual([t.index, t.time, t.playing], [0, 0, false]);
  t.step(-1);
  assert.deepEqual([t.index, t.time], [2, 400]);
});
