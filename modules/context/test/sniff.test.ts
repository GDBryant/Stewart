import { describe, expect, it } from "vitest";
import { base64ToBytes, sniffImage } from "../src/sniff.js";

const hex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (p) => parseInt(p, 16));

const PNG = hex("89504e470d0a1a0a00000000");
const JPEG = hex("ffd8ffe0001000000000");
const GIF = hex("47494638396100000000");
const BMP = hex("424d3600000000000000");
const WEBP = hex("524946462400000057454250000000");

describe("sniffImage", () => {
  it("identifies each supported format from its leading bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(GIF)).toBe("image/gif");
    expect(sniffImage(BMP)).toBe("image/bmp");
    expect(sniffImage(WEBP)).toBe("image/webp");
  });

  it("returns undefined for non-image or unknown bytes", () => {
    expect(sniffImage(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeUndefined();
    expect(sniffImage(hex("504b0304"))).toBeUndefined(); // zip
    expect(sniffImage(hex("755345746877"))).toBeUndefined(); // text
  });

  it("returns undefined for short buffers that cannot match a signature", () => {
    expect(sniffImage(new Uint8Array([]))).toBeUndefined();
    expect(sniffImage(hex("89"))).toBeUndefined();
    expect(sniffImage(hex("ffd8"))).toBeUndefined();
    expect(sniffImage(hex("424d41"))).toBe("image/bmp"); // BMP signature is only two bytes
    expect(sniffImage(hex("5249464608000000"))).toBeUndefined(); // RIFF but no WEBP tag
  });

  it("distinguishes RIFF containers that are not WebP", () => {
    expect(sniffImage(hex("524946462400000041564149"))).toBeUndefined(); // AVIF
    expect(sniffImage(WEBP)).toBe("image/webp");
  });
});

describe("base64ToBytes", () => {
  it("decodes valid base64", () => {
    expect(Array.from(base64ToBytes("aGVsbG8="))).toEqual([104, 101, 108, 108, 111]);
  });

  it("returns an empty buffer for malformed input instead of throwing", () => {
    expect(base64ToBytes("!!!not-base64!!!")).toEqual(new Uint8Array(0));
    expect(base64ToBytes("")).toEqual(new Uint8Array(0));
  });
});
