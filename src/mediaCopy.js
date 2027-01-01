// On Linux, WebKitGTK cannot play <audio> from the app's own URL scheme
// (tauri-apps/tauri#3725), and play-once GIFs need rewriting to loop. Both are
// served from copies held in memory, which the caller releases together.
export function createMediaCopies(read = (url) => fetch(url)) {
  let urls = [];
  return {
    async use(element, url, transform = (blob) => blob) {
      try {
        const response = await read(url);
        if (!response.ok) throw new Error("HTTP " + response.status);
        const copy = await transform(await response.blob());
        if (!copy || !element.isConnected) return;
        const copyUrl = URL.createObjectURL(copy);
        urls.push(copyUrl);
        element.src = copyUrl;
      } catch (e) {
        console.warn("[MEDIA] Could not copy " + url + ": " + e.message);
      }
    },
    release() {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls = [];
    },
  };
}

// Each media element that has loaded holds a decoder with dozens of open
// files; with many of them WebKitGTK starts failing at random. Assigning the
// source again frees it, and a player that has not preloaded opens no new one.
export function releaseOtherPlayers(players, current) {
  for (const player of players) {
    if (player === current || player.readyState === 0) continue;
    player.pause();
    const url = player.src;
    player.src = url;
  }
}

// Even with one decoder at a time, WebKitGTK now and then refuses a sound that
// plays on the next attempt. Players only load when asked to play, so an error
// means a start failed.
export function retryFailedStart(player) {
  let retried = false;
  player.addEventListener("playing", () => { retried = false; });
  player.addEventListener("error", () => {
    if (retried) return;
    retried = true;
    const url = player.src;
    player.src = url;
    player.play().catch((e) => console.warn("[MEDIA] Could not play: " + e.message));
  });
}
