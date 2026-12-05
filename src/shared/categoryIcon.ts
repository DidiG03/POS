/** Icon ids a category can wear on the till. Stored on `Category.icon`. */
export const CATEGORY_ICONS = [
  'utensils',
  'utensils-crossed',
  'chef-hat',
  'cooking-pot',
  'hand-platter',
  'coffee',
  'cup-soda',
  'glass-water',
  'wine',
  'beer',
  'martini',
  'bottle-wine',
  'milk',
  'soup',
  'salad',
  'leafy-green',
  'pizza',
  'sandwich',
  'hamburger',
  'beef',
  'drumstick',
  'fish',
  'shrimp',
  'egg-fried',
  'egg',
  'croissant',
  'wheat',
  'cake',
  'cake-slice',
  'cookie',
  'donut',
  'ice-cream-cone',
  'ice-cream-bowl',
  'candy',
  'lollipop',
  'popsicle',
  'popcorn',
  'apple',
  'banana',
  'cherry',
  'citrus',
  'grape',
  'carrot',
  'nut',
  'flame',
  'shopping-bag',
  'shopping-basket',
  'store',
  'package',
  'baby',
  'flower-2',
  'heart',
  'message-square',
] as const;

export type CategoryIconId = (typeof CATEGORY_ICONS)[number];

const ICON_SET = new Set<string>(CATEGORY_ICONS);

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** More specific phrases first so "hot drinks" is coffee, not a generic glass. */
const NAME_RULES: readonly [string, CategoryIconId][] = [
  ['sallat', 'salad'],
  ['salad', 'salad'],
  ['antipast', 'hand-platter'],
  ['starter', 'hand-platter'],
  ['prodhime mishi', 'beef'],
  ['mish', 'beef'],
  ['meat', 'beef'],
  ['deti', 'fish'],
  ['seafood', 'fish'],
  ['sushi', 'fish'],
  ['fish', 'fish'],
  ['embels', 'cake'],
  ['dessert', 'cake'],
  ['sweet', 'cake'],
  ['pica', 'pizza'],
  ['pizza', 'pizza'],
  ['ngroht', 'coffee'],
  ['hot drink', 'coffee'],
  ['kafe', 'coffee'],
  ['coffee', 'coffee'],
  ['fresk', 'cup-soda'],
  ['soft drink', 'cup-soda'],
  ['birr', 'beer'],
  ['beer', 'beer'],
  ['alkool', 'wine'],
  ['alcohol', 'wine'],
  ['wine', 'wine'],
  ['breakfast', 'egg-fried'],
  ['mengjes', 'egg-fried'],
  ['supe', 'soup'],
  ['soup', 'soup'],
  ['pasta', 'wheat'],
  ['burger', 'hamburger'],
  ['akull', 'ice-cream-cone'],
  ['ice cream', 'ice-cream-cone'],
  ['garnit', 'carrot'],
  ['side', 'carrot'],
  ['pije', 'glass-water'],
  ['drink', 'glass-water'],
  ['pjate', 'utensils'],
  ['food', 'utensils'],
  ['main', 'utensils'],
];

export function categoryIconOrNull(raw: unknown): CategoryIconId | null {
  const id = String(raw || '').trim();
  return ICON_SET.has(id) ? (id as CategoryIconId) : null;
}

/** A saved icon, or one guessed from the category name. */
export function resolveCategoryIcon(
  icon: unknown,
  name: string,
): CategoryIconId {
  const saved = categoryIconOrNull(icon);
  if (saved) return saved;
  const folded = fold(name);
  for (const [needle, id] of NAME_RULES) {
    if (folded.includes(needle)) return id;
  }
  return 'utensils';
}
