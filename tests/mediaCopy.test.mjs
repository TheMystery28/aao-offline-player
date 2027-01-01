import { test } from "node:test";
import assert from "node:assert/strict";
import { createMediaCopies, releaseOtherPlayers, retryFailedStart } from "../src/mediaCopy.js";

const serve = (bytes, type) => async () => new Response(new Blob([bytes], { type }));

test("a player is given an in-memory copy it can actually play", async () => {
  const copies = createMediaCopies(serve("sound", "audio/mpeg"));
  const player = { isConnected: true, src: "" };
  await copies.use(player, "aao://localhost/a.mp3");
  assert.match(player.src, /^blob:/);
  assert.equal(await (await fetch(player.src)).text(), "sound");
  assert.equal((await (await fetch(player.src)).blob()).type, "audio/mpeg");
});

test("a transform can decline to copy", async () => {
  const copies = createMediaCopies(serve("still", "image/png"));
  const image = { isConnected: true, src: "original" };
  await copies.use(image, "x.png", () => null);
  assert.equal(image.src, "original");
});

test("a failed read or a removed element leaves the source alone", async () => {
  const gone = { isConnected: false, src: "original" };
  await createMediaCopies(serve("x", "audio/wav")).use(gone, "x.wav");
  assert.equal(gone.src, "original");
  const player = { isConnected: true, src: "original" };
  await createMediaCopies(async () => new Response("no", { status: 404 })).use(player, "y.wav");
  assert.equal(player.src, "original");
});

test("releasing frees every copy", async () => {
  const copies = createMediaCopies(serve("sound", "audio/mpeg"));
  const player = { isConnected: true, src: "" };
  await copies.use(player, "a.mp3");
  copies.release();
  await assert.rejects(fetch(player.src));
});

test("only the player in use keeps its decoder", () => {
  const player = (readyState) => {
    const p = { readyState, paused: false, resets: 0, url: "blob:x" };
    p.pause = () => { p.paused = true; };
    Object.defineProperty(p, "src", { get: () => p.url, set: (v) => { p.url = v; p.resets++; } });
    return p;
  };
  const playing = player(4), used = player(4), untouched = player(0);
  releaseOtherPlayers([playing, used, untouched], playing);
  assert.deepEqual([playing.resets, playing.paused], [0, false]);
  // Reassigning the same source drops the decoder until it is played again.
  assert.deepEqual([used.resets, used.paused, used.src], [1, true, "blob:x"]);
  assert.equal(untouched.resets, 0);
});

test("a player that fails to start tries once more", () => {
  const p = Object.assign(new EventTarget(), { plays: 0, loads: 0, url: "blob:x" });
  Object.defineProperty(p, "src", { get: () => p.url, set: () => { p.loads++; } });
  p.play = async () => { p.plays++; };
  retryFailedStart(p);
  p.dispatchEvent(new Event("error"));
  p.dispatchEvent(new Event("error"));
  assert.deepEqual([p.loads, p.plays], [1, 1], "a file that is really broken stops there");
  p.dispatchEvent(new Event("playing"));
  p.dispatchEvent(new Event("error"));
  assert.deepEqual([p.loads, p.plays], [2, 2]);
});
