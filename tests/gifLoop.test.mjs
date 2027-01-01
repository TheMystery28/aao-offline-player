import { test } from "node:test";
import assert from "node:assert/strict";
import { loopingGif } from "../src/gifLoop.js";

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0];
const delay = [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
const repeat = (count) => [0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, count & 255, count >> 8, 0];
const forever = repeat(0);
// One-pixel image with a two-colour table.
const header = [...ascii("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255];
const gif = (...blocks) => new Uint8Array([...header, ...blocks.flat(), 0x3b]);

test("a GIF that plays once is told to loop forever", () => {
  const once = gif(delay, frame, delay, frame);
  assert.deepEqual(loopingGif(once), gif(forever, delay, frame, delay, frame));
  assert.deepEqual(once, gif(delay, frame, delay, frame), "the original is not modified");
});

test("a limited number of repeats becomes endless", () => {
  assert.deepEqual(loopingGif(gif(repeat(3), delay, frame)), gif(forever, delay, frame));
});

test("files with nothing to change are left alone", () => {
  assert.equal(loopingGif(gif(forever, delay, frame)), null);
  assert.equal(loopingGif(new Uint8Array([0x89, ...ascii("PNG\r\n"), 0, 0, 0, 0, 0, 0, 0, 0])), null);
  assert.equal(loopingGif(new Uint8Array(ascii("GIF89a"))), null, "truncated");
});
