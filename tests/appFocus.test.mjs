import { test } from "node:test";
import assert from "node:assert/strict";
import { forwardAppFocus } from "../src/appFocus.js";

function setup(focused) {
  const sent = [];
  let onFocus;
  const appWindow = {
    onFocusChanged: (handler) => { onFocus = handler; },
    isFocused: async () => focused,
  };
  const frameWindow = { postMessage: (data) => sent.push(data) };
  const launcher = new EventTarget();
  forwardAppFocus(appWindow, { contentWindow: frameWindow }, launcher);
  const ask = async (source) => {
    const event = new Event("message");
    Object.defineProperties(event, { data: { value: { type: "aao-app-focus-query" } }, source: { value: source } });
    launcher.dispatchEvent(event);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { sent, frameWindow, ask, change: (value) => onFocus({ payload: value }) };
}

test("window focus changes are passed to the game frame", () => {
  const { sent, change } = setup(true);
  change(false);
  change(true);
  assert.deepEqual(sent, [
    { type: "aao-app-focus", focused: false },
    { type: "aao-app-focus", focused: true },
  ]);
});

test("the game frame can ask for the current focus", async () => {
  const { sent, frameWindow, ask } = setup(false);
  await ask(frameWindow);
  assert.deepEqual(sent, [{ type: "aao-app-focus", focused: false }]);
});

test("a question from another window is ignored", async () => {
  const { sent, ask } = setup(false);
  await ask({});
  assert.deepEqual(sent, []);
});
