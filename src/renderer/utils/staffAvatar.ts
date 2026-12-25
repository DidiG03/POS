/** Initials and a steady colour for a staff member's round avatar. */
export function staffInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const first = parts[0]?.[0] || '';
  const second = parts[1]?.[0] || '';
  return (first + second).toUpperCase() || '?';
}

/**
 * A steady hue per person, from their name, so each staff member keeps the
 * same colour on every device and is quicker to spot in the list.
 */
export function staffAvatarHue(name: string): number {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const hues = [210, 265, 330, 15, 40, 150, 185, 290];
  return hues[h % hues.length];
}
