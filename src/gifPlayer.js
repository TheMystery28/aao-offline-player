// Video-like controls for the large view of an animated GIF: the frames are
// drawn on a canvas so that playback can be paused, scrubbed and stepped.
import { decodeGif, createTimeline } from "./gifTimeline.js";

const seconds = (ms) => (ms / 1000).toFixed(1);

export function createGifPlayer({ canvas, bar, button, slider, label }) {
  let gif = null;
  let timeline = null;
  let request = 0;
  let last = 0;
  let drawn = -1;

  function render() {
    if (drawn !== timeline.index) {
      drawn = timeline.index;
      canvas.getContext("2d").putImageData(new ImageData(gif.frames[drawn].pixels, gif.width, gif.height), 0, 0);
    }
    slider.value = String(timeline.time);
    // Only when it changes: replacing the text mid-press would lose the click.
    const action = timeline.playing ? "Pause" : "Play";
    if (button.textContent !== action) button.textContent = action;
    label.textContent = `${seconds(timeline.time)} / ${seconds(timeline.duration)} s \u00b7 frame ${timeline.index + 1}/${timeline.count}`;
  }

  function tick(now) {
    if (last) timeline.advance(now - last);
    last = now;
    render();
    request = requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(request);
    gif = timeline = null;
    canvas.classList.add("hidden");
    bar.classList.add("hidden");
  }

  button.addEventListener("click", () => { timeline?.toggle(); });
  slider.addEventListener("input", () => {
    if (!timeline) return;
    if (timeline.playing) timeline.toggle();
    timeline.seek(Number(slider.value));
  });

  return {
    stop,
    // Returns false for a still picture, which the plain image shows already.
    show(bytes) {
      stop();
      const decoded = decodeGif(bytes);
      if (decoded.frames.length < 2) return false;
      gif = decoded;
      timeline = createTimeline(gif.frames);
      canvas.width = gif.width;
      canvas.height = gif.height;
      slider.max = String(timeline.duration - 1);
      canvas.classList.remove("hidden");
      bar.classList.remove("hidden");
      drawn = -1;
      last = 0;
      request = requestAnimationFrame(tick);
      return true;
    },
    toggle() { timeline?.toggle(); },
    step(by) { timeline?.step(by); },
  };
}
