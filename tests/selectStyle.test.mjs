import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const selectRules = rules.filter((r) => /(^|[\s,.])select(?![\w-])/.test(r.selector));

// WebKitGTK paints a native light box behind a dropdown, whatever its background
// says, while keeping the theme's light text.
test("dropdowns are drawn with the theme's colours, not the system's", () => {
  const base = selectRules.find((r) => /(^|\n)select$/.test(r.selector));
  assert.ok(base, "no rule for every select");
  assert.match(base.body, /(^|\s)appearance:\s*none/);
  assert.match(base.body, /background-color:\s*var\(--bg-input\)/);
  assert.match(base.body, /background-image:/, "the arrow has to be drawn once the native one is gone");
});

test("no later rule wipes the arrow with the background shorthand", () => {
  for (const rule of selectRules) {
    assert.doesNotMatch(rule.body, /(^|\s)background:/, rule.selector);
  }
});
