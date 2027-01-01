import { test } from "node:test";
import assert from "node:assert/strict";
import { onDragGesture } from "../src/windowDrag.js";

function setup(ignore) {
  const bar = new EventTarget();
  let drags = 0;
  onDragGesture(bar, () => { drags++; }, ignore);
  const mouse = (type, x, buttons = 1, target) => {
    const event = new Event(type);
    Object.defineProperties(event, { clientX: { value: x }, clientY: { value: 10 }, buttons: { value: buttons } });
    if (target) Object.defineProperty(event, "target", { value: target });
    bar.dispatchEvent(event);
  };
  return { mouse, drags: () => drags };
}

test("a click does not start a window drag", () => {
  const { mouse, drags } = setup();
  mouse("mousedown", 100);
  mouse("mousemove", 101);
  mouse("mouseup", 101, 0);
  mouse("mousemove", 200, 0);
  assert.equal(drags(), 0);
});

test("moving with the button held starts one drag", () => {
  const { mouse, drags } = setup();
  mouse("mousedown", 100);
  mouse("mousemove", 110);
  mouse("mousemove", 130);
  assert.equal(drags(), 1);
});

test("a button released outside the bar cancels the gesture", () => {
  const { mouse, drags } = setup();
  mouse("mousedown", 100);
  mouse("mousemove", 150, 0);
  mouse("mousemove", 180);
  assert.equal(drags(), 0);
});

test("other mouse buttons and ignored targets never drag", () => {
  const ignored = {};
  const { mouse, drags } = setup(ignored);
  mouse("mousedown", 100, 2);
  mouse("mousemove", 150, 2);
  mouse("mousedown", 100, 1, ignored);
  mouse("mousemove", 150);
  assert.equal(drags(), 0);
});
