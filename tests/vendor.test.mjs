import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the copied GIF decoder matches the installed package", () => {
  const installed = read("node_modules/@jimp/js-gif/dist/esm/reader.js");
  assert.ok(read("src/vendor/gifReader.js").endsWith(installed));
});
