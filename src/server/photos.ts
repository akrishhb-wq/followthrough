import sharp from "sharp";
import { UserError } from "./errors";

const HASH_WIDTH = 17;
const HASH_HEIGHT = 16;
/** Bits of 256 that may differ before two photos count as different. */
export const SAME_PHOTO_BITS = 12;

/** Re-encodes an upload, which also strips location and camera data, and fingerprints it. */
export async function preparePhoto(input: Buffer): Promise<{ jpeg: Buffer; hash: string }> {
  try {
    const jpeg = await sharp(input, { limitInputPixels: 40_000_000, failOn: "error" })
      .rotate()
      .resize(1280, 1280, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    const stats = await sharp(jpeg).greyscale().stats();
    if ((stats.channels[0]?.stdev ?? 0) < 6) throw new UserError("That photo came out blank. Check the lens and the light, then try again.");
    const pixels = await sharp(jpeg).greyscale().resize(HASH_WIDTH, HASH_HEIGHT, { fit: "fill" }).raw().toBuffer();
    let bits = "";
    for (let y = 0; y < HASH_HEIGHT; y++) {
      for (let x = 0; x < HASH_WIDTH - 1; x++) bits += pixels[y * HASH_WIDTH + x]! > pixels[y * HASH_WIDTH + x + 1]! ? "1" : "0";
    }
    return { jpeg, hash: bits.replace(/.{4}/g, (four) => parseInt(four, 2).toString(16)) };
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError("That photo couldn't be read. Take another one.");
  }
}

export function hashDistance(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    for (let bits = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16); bits; bits &= bits - 1) distance++;
  }
  return distance;
}
