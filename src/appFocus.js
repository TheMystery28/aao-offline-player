// The game runs in a frame, which cannot tell "the app lost focus" apart from
// "focus moved to the launcher around it". The window can, so its focus state
// is passed down to the frame, along with whether the player wants the game to
// carry on without focus. That choice is a launcher setting the game can change.
export function forwardAppFocus(appWindow, gameFrame, messageTarget, keepPlayingBox) {
  const send = (focused) => {
    if (gameFrame.contentWindow) {
      gameFrame.contentWindow.postMessage(
        { type: "aao-app-focus", focused, keepPlaying: !!keepPlayingBox?.checked },
        "*"
      );
    }
  };
  appWindow.onFocusChanged(({ payload }) => send(payload));
  messageTarget.addEventListener("message", async (event) => {
    if (event.source !== gameFrame.contentWindow) return;
    const type = event.data?.type;
    if (type === "aao-keep-playing" && keepPlayingBox) {
      keepPlayingBox.checked = !!event.data.value;
      keepPlayingBox.dispatchEvent(new Event("change"));
    } else if (type !== "aao-app-focus-query") {
      return;
    }
    // Only changes are reported, so a case loading while the app is in the
    // background asks for the state it missed.
    send(await appWindow.isFocused());
  });
}

// Android's window never reports being focused (tao answers false), which left
// the game paused for good. There the page's visibility alone pauses the game,
// so the focus is not forwarded and its setting is not offered.
export function setUpAppFocus({ userAgent, appWindow, gameFrame, messageTarget, keepPlayingBox }) {
  if (/Android/i.test(userAgent)) {
    keepPlayingBox?.closest(".settings-group")?.classList.add("hidden");
    return;
  }
  forwardAppFocus(appWindow, gameFrame, messageTarget, keepPlayingBox);
}
