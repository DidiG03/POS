import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type Ref,
} from 'react';
import { CATEGORY_ICONS, type CategoryIconId } from '@shared/categoryIcon';
import {
  Apple,
  Baby,
  Banana,
  Beef,
  Beer,
  BottleWine,
  Cake,
  CakeSlice,
  Candy,
  Carrot,
  ChefHat,
  Cherry,
  Citrus,
  Coffee,
  Cookie,
  CookingPot,
  Croissant,
  CupSoda,
  Donut,
  Drumstick,
  Egg,
  EggFried,
  Fish,
  Flame,
  Flower2,
  GlassWater,
  Grape,
  Hamburger,
  HandPlatter,
  Heart,
  IceCreamBowl,
  IceCreamCone,
  LeafyGreen,
  Lollipop,
  Martini,
  MessageSquare,
  Milk,
  Nut,
  Package,
  Pizza,
  Popcorn,
  Popsicle,
  Salad,
  Sandwich,
  ShoppingBag,
  ShoppingBasket,
  Shrimp,
  Soup,
  Store,
  Utensils,
  UtensilsCrossed,
  Wheat,
  Wine,
} from './lucideIcons';

type Glyph = ComponentType<{
  className?: string;
  strokeWidth?: number;
  viewBox?: string;
  ref?: Ref<SVGSVGElement>;
  'aria-hidden'?: boolean | 'true';
}>;

const STROKE = 1.75;
/** Share of the box the glyph's longer side fills, whatever its shape. */
const FILL = 0.92;

const ICONS: Record<CategoryIconId, Glyph> = {
  utensils: Utensils,
  'utensils-crossed': UtensilsCrossed,
  'chef-hat': ChefHat,
  'cooking-pot': CookingPot,
  'hand-platter': HandPlatter,
  coffee: Coffee,
  'cup-soda': CupSoda,
  'glass-water': GlassWater,
  wine: Wine,
  beer: Beer,
  martini: Martini,
  'bottle-wine': BottleWine,
  milk: Milk,
  soup: Soup,
  salad: Salad,
  'leafy-green': LeafyGreen,
  pizza: Pizza,
  sandwich: Sandwich,
  hamburger: Hamburger,
  beef: Beef,
  drumstick: Drumstick,
  fish: Fish,
  shrimp: Shrimp,
  'egg-fried': EggFried,
  egg: Egg,
  croissant: Croissant,
  wheat: Wheat,
  cake: Cake,
  'cake-slice': CakeSlice,
  cookie: Cookie,
  donut: Donut,
  'ice-cream-cone': IceCreamCone,
  'ice-cream-bowl': IceCreamBowl,
  candy: Candy,
  lollipop: Lollipop,
  popsicle: Popsicle,
  popcorn: Popcorn,
  apple: Apple,
  banana: Banana,
  cherry: Cherry,
  citrus: Citrus,
  grape: Grape,
  carrot: Carrot,
  nut: Nut,
  flame: Flame,
  'shopping-bag': ShoppingBag,
  'shopping-basket': ShoppingBasket,
  store: Store,
  package: Package,
  baby: Baby,
  'flower-2': Flower2,
  heart: Heart,
  'message-square': MessageSquare,
};

export function CategoryGlyph({
  id,
  className,
}: {
  id: CategoryIconId;
  className?: string;
}) {
  const Icon = ICONS[id] ?? Utensils;
  // Lucide glyphs fill their 24×24 grid unevenly (a heart nearly fills it,
  // a cup leaves a wide margin), so side by side some looked bigger. Fit
  // the view box to each glyph's drawn outline so they all reach the same
  // size, and scale the stroke with it so lines stay equally thick.
  const ref = useRef<SVGSVGElement>(null);
  const [fit, setFit] = useState<{ id: string; vb: string; sw: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof el.getBBox !== 'function') return;
    try {
      const b = el.getBBox();
      const side = Math.max(b.width, b.height);
      if (!(side > 0)) return;
      const v = (side + STROKE) / FILL;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      setFit({
        id,
        vb: `${cx - v / 2} ${cy - v / 2} ${v} ${v}`,
        sw: (STROKE * v) / 24,
      });
    } catch {
      // Not laid out (hidden, or no SVG layout): keep the plain glyph.
    }
  }, [id]);
  const fitted = fit && fit.id === id ? fit : null;
  return (
    <Icon
      ref={ref}
      className={className}
      strokeWidth={fitted ? fitted.sw : STROKE}
      {...(fitted ? { viewBox: fitted.vb } : {})}
      aria-hidden
    />
  );
}

export function CategoryIconPicker({
  value,
  onChange,
  disabled,
}: {
  value: CategoryIconId;
  onChange: (next: CategoryIconId) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid max-h-52 grid-cols-8 gap-1 overflow-auto pr-1 sm:grid-cols-10">
      {CATEGORY_ICONS.map((id) => {
        const selected = id === value;
        return (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            aria-label={id}
            onClick={() => onChange(id)}
            className={
              selected
                ? 'flex size-9 items-center justify-center rounded-md border border-[var(--pos-accent)] bg-[var(--pos-accent-soft)] text-[var(--pos-fg)]'
                : 'flex size-9 items-center justify-center rounded-md border border-transparent text-[var(--pos-fg-muted)] hover:bg-black/5 hover:text-[var(--pos-fg)]'
            }
          >
            <CategoryGlyph id={id} className="size-[18px]" />
          </button>
        );
      })}
    </div>
  );
}
