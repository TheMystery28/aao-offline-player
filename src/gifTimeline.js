// Decodes a GIF into whole frames and keeps track of the position in them, so
// that an animation can be paused, scrubbed and stepped like a video.
import { readGif, drawFrames } from "./vendor/gifReader.js";

// Browsers show frames that ask for less than 20 ms for 100 ms instead.
const MIN_DELAY_MS = 20;
const DEFAULT_DELAY_MS = 100;

export function decodeGif(bytes) {
  const gif = readGif(bytes);
  const frames = [];
  for (const image of drawFrames(bytes, gif)) {
    const delay = gif.frames[frames.length].delay * 10;
    // The decoder reuses its buffer, so each frame is copied out of it.
    frames.push({ pixels: new Uint8ClampedArray(image), delay: delay < MIN_DELAY_MS ? DEFAULT_DELAY_MS : delay });
  }
  return { width: gif.width, height: gif.height, frames };
}

export function createTimeline(frames) {
  const starts = [];
  let duration = 0;
  for (const frame of frames) {
    starts.push(duration);
    duration += frame.delay;
  }
  let time = 0;
  let playing = true;
  const indexAt = (ms) => {
    let i = starts.length - 1;
    while (i > 0 && starts[i] > ms) i--;
    return i;
  };
  return {
    duration,
    count: frames.length,
    get time() { return time; },
    get playing() { return playing; },
    get index() { return indexAt(time); },
    advance(ms) { if (playing) time = (time + ms) % duration; },
    toggle() { playing = !playing; },
    seek(ms) { time = Math.min(Math.max(ms, 0), duration - 1); },
    step(by) {
      playing = false;
      time = starts[(indexAt(time) + by + starts.length) % starts.length];
    },
  };
}
