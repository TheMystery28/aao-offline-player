// The game runs in a frame, which cannot tell "the app lost focus" apart from
// "focus moved to the launcher around it". The window can, so its focus state
// is passed down to the frame.
export function forwardAppFocus(appWindow, gameFrame, messageTarget) {
  const send = (focused) => {
    if (gameFrame.contentWindow) {
      gameFrame.contentWindow.postMessage({ type: "aao-app-focus", focused }, "*");
    }
  };
  appWindow.onFocusChanged(({ payload }) => send(payload));
  // Only changes are reported, so a case loading while the app is in the
  // background asks for the state it missed.
  messageTarget.addEventListener("message", async (event) => {
    if (event.data?.type !== "aao-app-focus-query" || event.source !== gameFrame.contentWindow) return;
    send(await appWindow.isFocused());
  });
}
