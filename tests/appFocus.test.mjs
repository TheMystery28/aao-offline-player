import { test } from "node:test";
import assert from "node:assert/strict";
import { forwardAppFocus, setUpAppFocus } from "../src/appFocus.js";

function setup(focused, keepPlaying = false) {
  const sent = [];
  let onFocus;
  const appWindow = {
    onFocusChanged: (handler) => { onFocus = handler; },
    isFocused: async () => focused,
  };
  const frameWindow = { postMessage: (data) => sent.push(data) };
  const launcher = new EventTarget();
  const checkbox = Object.assign(new EventTarget(), { checked: keepPlaying });
  let saved = 0;
  checkbox.addEventListener("change", () => { saved++; });
  forwardAppFocus(appWindow, { contentWindow: frameWindow }, launcher, checkbox);
  const receive = async (data, source) => {
    const event = new Event("message");
    Object.defineProperties(event, { data: { value: data }, source: { value: source } });
    launcher.dispatchEvent(event);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const ask = (source) => receive({ type: "aao-app-focus-query" }, source);
  return { sent, frameWindow, ask, receive, checkbox, saved: () => saved, change: (value) => onFocus({ payload: value }) };
}

test("window focus changes are passed to the game frame", () => {
  const { sent, change } = setup(true);
  change(false);
  change(true);
  assert.deepEqual(sent, [
    { type: "aao-app-focus", focused: false, keepPlaying: false },
    { type: "aao-app-focus", focused: true, keepPlaying: false },
  ]);
});

test("the game frame can ask for the current focus", async () => {
  const { sent, frameWindow, ask } = setup(false);
  await ask(frameWindow);
  assert.deepEqual(sent, [{ type: "aao-app-focus", focused: false, keepPlaying: false }]);
});

test("a question from another window is ignored", async () => {
  const { sent, ask } = setup(false);
  await ask({});
  assert.deepEqual(sent, []);
});

test("the frame is told when the game should keep playing", async () => {
  const { sent, frameWindow, ask } = setup(false, true);
  await ask(frameWindow);
  assert.deepEqual(sent, [{ type: "aao-app-focus", focused: false, keepPlaying: true }]);
});

test("a change made in the game is saved as the launcher setting", async () => {
  const { sent, frameWindow, receive, checkbox, saved } = setup(true);
  await receive({ type: "aao-keep-playing", value: true }, frameWindow);
  assert.equal(checkbox.checked, true);
  assert.equal(saved(), 1);
  assert.deepEqual(sent, [{ type: "aao-app-focus", focused: true, keepPlaying: true }]);
});

test("another window cannot change the setting", async () => {
  const { receive, checkbox, saved } = setup(true);
  await receive({ type: "aao-keep-playing", value: true }, {});
  assert.equal(checkbox.checked, false);
  assert.equal(saved(), 0);
});

const parts = () => {
  let listened = 0;
  const hidden = [];
  const group = { classList: { add: (name) => hidden.push(name) } };
  return {
    appWindow: { onFocusChanged: () => { listened++; }, isFocused: async () => false },
    gameFrame: { contentWindow: { postMessage() {} } },
    messageTarget: new EventTarget(),
    keepPlayingBox: { checked: false, closest: () => group },
    listened: () => listened,
    hidden,
  };
};

// Android reports every window as unfocused, which left the game paused for good.
test("on Android the window's focus is not used and the setting is hidden", () => {
  const p = parts();
  setUpAppFocus({ ...p, userAgent: "Mozilla/5.0 (Linux; Android 14; wv)" });
  assert.equal(p.listened(), 0);
  assert.deepEqual(p.hidden, ["hidden"]);
});

test("on desktop focus is forwarded and the setting stays", () => {
  const p = parts();
  setUpAppFocus({ ...p, userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
  assert.equal(p.listened(), 1);
  assert.deepEqual(p.hidden, []);
});
