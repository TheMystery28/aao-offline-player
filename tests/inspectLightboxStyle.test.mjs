import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("the large view scales an asset to the window, small or big", () => {
  const body = css.match(/\.inspect-lightbox-image\s*\{([^}]*)\}/)[1];
  for (const rule of [/(^|\s)width:\s*100%/, /(^|\s)height:\s*100%/, /object-fit:\s*contain/, /min-width:\s*0/, /min-height:\s*0/]) {
    assert.match(body, rule);
  }
});
