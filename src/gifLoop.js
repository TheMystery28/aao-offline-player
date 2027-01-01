// Many Ace Attorney GIFs are authored to play once, which leaves the asset
// inspector showing their last frame. This returns a copy that loops forever,
// or null when the bytes are not a GIF or already do.
const REPEAT_FOREVER = [0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0];
// The extension introducer and application name, before the repeat count.
const BLOCK_ID = REPEAT_FOREVER.slice(0, 14);
const COUNT_AT = 16;

export function loopingGif(bytes) {
  if (bytes.length < 13 || String.fromCharCode(...bytes.subarray(0, 3)) !== "GIF") return null;
  const packed = bytes[10];
  const start = 13 + (packed & 0x80 ? 3 * (2 << (packed & 7)) : 0);
  const at = findRepeatBlock(bytes);
  if (at === -1) {
    const copy = new Uint8Array(bytes.length + REPEAT_FOREVER.length);
    copy.set(bytes.subarray(0, start));
    copy.set(REPEAT_FOREVER, start);
    copy.set(bytes.subarray(start), start + REPEAT_FOREVER.length);
    return copy;
  }
  if (bytes[at + COUNT_AT] === 0 && bytes[at + COUNT_AT + 1] === 0) return null;
  const copy = bytes.slice();
  copy[at + COUNT_AT] = 0;
  copy[at + COUNT_AT + 1] = 0;
  return copy;
}

function findRepeatBlock(bytes) {
  for (let i = 13; i + REPEAT_FOREVER.length <= bytes.length; i++) {
    if (BLOCK_ID.every((value, k) => bytes[i + k] === value)) return i;
  }
  return -1;
}
