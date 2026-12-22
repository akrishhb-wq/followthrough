import { createHmac } from "node:crypto";

const WORDS = (
  "acorn amber anchor apple apron arrow autumn badge bagel bamboo banjo basil basket beach bench birch biscuit " +
  "blanket bottle branch brick bridge bronze bucket butter button cactus camera candle canoe canvas carrot castle " +
  "cedar chalk cherry circle clay cliff clock cloud clover cobalt cocoa comet copper coral cotton cricket crystal " +
  "cushion daisy desert dolphin drum eagle echo ember engine falcon feather fern fiddle flame flint forest fossil " +
  "fountain garden garnet ginger glacier globe granite guitar harbour harvest hazel helmet heron honey horizon " +
  "indigo island ivory jacket jasmine jigsaw juniper kettle kite koala ladder lagoon lantern lemon library lily " +
  "linen lobster lotus magnet mango maple marble meadow melon mirror mitten moss mountain muffin nectar needle " +
  "noodle oak oasis ocean olive onion orange orbit orchid otter paddle palm panda papaya parcel pebble pencil " +
  "pepper piano pickle pillow pine planet plum pocket pond poppy potato prism pumpkin quartz quilt rabbit radish " +
  "raven ribbon river robin rocket saddle saffron salmon sandal scarf shell silver sparrow spoon spruce stone " +
  "sunset swan teapot thistle thunder tiger timber toast tomato trumpet tulip tunnel turtle umbrella valley vanilla " +
  "velvet violin walnut whistle willow window winter wombat yarrow zebra"
).split(" ");

/** Two words a person writes down and holds in their photo. New for each person, each day. */
export function codeWord(secret: string, enrolmentId: string, day: number): string {
  const digest = createHmac("sha256", secret).update(`${enrolmentId}:${day}`).digest();
  return `${WORDS[digest.readUInt32BE(0) % WORDS.length]} ${WORDS[digest.readUInt32BE(4) % WORDS.length]}`;
}

/** Repeatable pick for the hand audit, so nobody can re-roll it. */
export function pickedForAudit(secret: string, enrolmentId: string, rate: number): boolean {
  const digest = createHmac("sha256", secret).update(`audit:${enrolmentId}`).digest();
  return digest.readUInt32BE(0) / 2 ** 32 < rate;
}
