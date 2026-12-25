import { extendTailwindMerge } from 'tailwind-merge';

/**
 * Our own font sizes and colours (styles/index.css `@theme`). Without them
 * tailwind-merge reads `text-ui` as a colour and drops it when a real
 * colour such as `text-gray-100` comes later in the same class list.
 */
const STATUS = ['success', 'warning', 'danger', 'info', 'notice'].flatMap(
  (tone) => [
    tone,
    `${tone}-strong`,
    `${tone}-soft`,
    `${tone}-line`,
    `${tone}-on`,
  ],
);

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['2xs', 'ui', 'md', 'display', 'hero'],
      color: [...STATUS, 'accent', 'accent-strong', 'accent-soft', 'accent-on'],
    },
  },
});

/** Join class names and let a later Tailwind class win over an earlier one. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return twMerge(parts.filter(Boolean).join(' '));
}
