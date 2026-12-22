import type { ImageType } from './options.ts';

/** Reads the real pixel size from the encoded image. */
export function imageSize(b: Buffer, type: ImageType): { width: number; height: number } {
  if (type === 'png') return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (type === 'webp') {
    const chunk = b.toString('latin1', 12, 16);
    if (chunk === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (chunk === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  // JPEG: walk the segments up to the start-of-frame marker, which holds the size.
  let i = 2;
  while (i + 9 < b.length) {
    const marker = b.readUInt8(i + 1);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('Could not read the JPEG size.');
}
