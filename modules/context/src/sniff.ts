/** Magic-byte signatures (leading bytes of each image format). */
const SIGNATURES: { type: string; bytes: number[] }[] = [
  { type: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { type: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { type: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38] },
  { type: "image/bmp", bytes: [0x42, 0x4d] },
];

/** WebP is RIFF + "WEBP" at offset 8. */
const WEBP = { type: "image/webp", magic: [0x52, 0x49, 0x46, 0x46], webp: [0x57, 0x45, 0x42, 0x50] };

/**
 * Identify an image's media type from its bytes. Declared types (clipboard
 * heuristics, file extensions) are unreliable, so the wire type is corrected
 * from what the data actually is. `undefined` when the bytes match no known format.
 */
export function sniffImage(bytes: Uint8Array): string | undefined {
  for (const sig of SIGNATURES) {
    if (bytes.length >= sig.bytes.length && sig.bytes.every((b, i) => bytes[i] === b)) return sig.type;
  }
  if (bytes.length >= 12 && WEBP.magic.every((b, i) => bytes[i] === b) && WEBP.webp.every((b, i) => bytes[8 + i] === b)) {
    return WEBP.type;
  }
  return undefined;
}

/** Decode base64 without throwing on malformed input (bad input yields a short/empty buffer). */
export function base64ToBytes(b64: string): Uint8Array {
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}
