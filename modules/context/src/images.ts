import { base64ToBytes, sniffImage } from "./sniff.js";

/** v1 ImageLimits: 5 MB per image, 50 MB read cap, 5 per message. */
export const IMAGE_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxReadBytes: 50 * 1024 * 1024,
  maxPerMessage: 5,
};

/** Base64 string or `data:` URI → { mediaType, base64 }. */
export function parseImageData(raw: string): { mediaType: string; base64: string } {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(raw);
  if (m) return { mediaType: m[1], base64: m[2] };
  return { mediaType: "image/png", base64: raw };
}

/** Media type from the leading bytes (first 16 base64 chars = 12 bytes), ignoring the declared type. */
function sniffBase64(base64: string): string | undefined {
  return sniffImage(base64ToBytes(base64.replace(/\s/g, "").slice(0, 16)));
}

/** Attachments for a new user message: enforce limits, sniff bytes to correct the type, drop non-images. */
export function normalizeImages(images: string[]): { images: string[]; dropped: number } {
  const out: string[] = [];
  let dropped = 0;
  for (const raw of images.slice(0, IMAGE_LIMITS.maxPerMessage)) {
    const { base64 } = parseImageData(raw);
    const mediaType = sniffBase64(base64);
    if (!mediaType) {
      dropped++;
      continue;
    }
    const bytes = Math.floor(base64.length * 0.75);
    if (bytes > IMAGE_LIMITS.maxBytes) {
      dropped++;
      continue;
    }
    out.push(`data:${mediaType};base64,${base64}`);
  }
  dropped += Math.max(0, images.length - IMAGE_LIMITS.maxPerMessage);
  return { images: out, dropped };
}
