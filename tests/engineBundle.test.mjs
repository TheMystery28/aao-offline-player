import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the desktop bundle ships every script the player page loads", () => {
  const resources = Object.keys(JSON.parse(read("src-tauri/tauri.conf.json")).bundle.resources);
  const scripts = [...read("engine/player.html").matchAll(/<script[^>]+src="([^"?]+)"/g)].map((m) => m[1]);
  assert.ok(scripts.length > 0);
  for (const script of scripts) {
    const path = `../engine/${script}`;
    const shipped = resources.some((entry) => entry === path || (entry.endsWith("/") && path.startsWith(entry)));
    assert.ok(shipped, `${script} is missing from bundle.resources`);
  }
});
