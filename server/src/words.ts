import { randomInt } from 'node:crypto';

// 256 words = 8 bits each, so a 12-word recovery code carries 96 bits.
// prettier-ignore
export const WORDS = [
  'apple', 'arrow', 'autumn', 'badge', 'baker', 'bamboo', 'banana', 'barrel', 'basket', 'beach', 'beacon', 'berry', 'birch', 'blanket', 'bloom', 'boat',
  'bottle', 'branch', 'bread', 'breeze', 'brick', 'bridge', 'brook', 'brush', 'bucket', 'butter', 'button', 'cabin', 'cactus', 'camel', 'candle', 'canyon',
  'carpet', 'carrot', 'castle', 'cedar', 'chalk', 'cherry', 'chimney', 'circle', 'clay', 'cliff', 'cloud', 'clover', 'coast', 'cobalt', 'cocoa', 'comet',
  'copper', 'coral', 'cotton', 'cradle', 'crane', 'creek', 'cricket', 'crown', 'crystal', 'curtain', 'daisy', 'dawn', 'desert', 'dolphin', 'donkey', 'dragon',
  'drum', 'eagle', 'earth', 'ember', 'engine', 'fabric', 'falcon', 'feather', 'fennel', 'ferry', 'fiddle', 'field', 'finch', 'flame', 'flint', 'flour',
  'flute', 'forest', 'fossil', 'fountain', 'fox', 'garden', 'garlic', 'ginger', 'glacier', 'globe', 'goose', 'granite', 'grape', 'harbor', 'harvest', 'hazel',
  'hedge', 'heron', 'hill', 'honey', 'horizon', 'island', 'ivory', 'jacket', 'jasmine', 'jungle', 'juniper', 'kettle', 'kitten', 'ladder', 'lagoon', 'lantern',
  'lemon', 'lentil', 'linen', 'lizard', 'lobster', 'lotus', 'magnet', 'mango', 'maple', 'marble', 'meadow', 'melon', 'mint', 'mirror', 'moss', 'mountain',
  'muffin', 'mushroom', 'nectar', 'needle', 'nest', 'nutmeg', 'oasis', 'ocean', 'olive', 'onion', 'orange', 'orchard', 'otter', 'owl', 'oyster', 'paddle',
  'panda', 'pantry', 'parrot', 'pasta', 'peach', 'pebble', 'pencil', 'pepper', 'pigeon', 'pillow', 'pine', 'planet', 'plum', 'pocket', 'pond', 'poppy',
  'potato', 'prairie', 'pumpkin', 'puzzle', 'quartz', 'rabbit', 'radish', 'rain', 'raven', 'reef', 'ribbon', 'river', 'robin', 'rocket', 'rope', 'saddle',
  'saffron', 'sail', 'salmon', 'sand', 'scarf', 'shadow', 'shell', 'shovel', 'silver', 'sky', 'sled', 'snow', 'sparrow', 'spice', 'spoon', 'spruce',
  'stable', 'star', 'stone', 'storm', 'straw', 'stream', 'sugar', 'summer', 'sunset', 'swan', 'table', 'thistle', 'thunder', 'tiger', 'timber', 'toast',
  'tomato', 'torch', 'tower', 'trail', 'tulip', 'tunnel', 'turtle', 'valley', 'velvet', 'violet', 'walnut', 'water', 'whale', 'wheat', 'willow', 'window',
  'winter', 'wolf', 'wool', 'yarn', 'zebra', 'anchor', 'almond', 'amber', 'apron', 'atlas', 'bison', 'bonnet', 'cellar', 'cider', 'dune', 'elm',
  'fern', 'fig', 'gravel', 'hammer', 'hazelnut', 'ink', 'jar', 'kelp', 'lark', 'lime', 'mitten', 'oak', 'pear', 'quill', 'rye', 'tent',
];

export const RECOVERY_WORD_COUNT = 12;

export function newRecoveryCode(): string {
  return Array.from({ length: RECOVERY_WORD_COUNT }, () => WORDS[randomInt(WORDS.length)]).join(' ');
}

/** Makes what a person typed comparable: lower case, single spaces. */
export function normalizeRecoveryCode(input: string): string {
  return input.toLowerCase().split(/[^a-z]+/).filter(Boolean).join(' ');
}
