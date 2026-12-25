/**
 * Albanian padded by about 40%, for checking that phone screens still fit
 * before a release. Turn it on in a dev build with localStorage
 * `pos-ui-lang` = `qps` (the code reloads the Albanian catalog and pads it).
 */
export function padForLength(value: string): string {
  const text = String(value ?? '');
  if (text.length < 2) return text;
  const extra = Math.max(1, Math.ceil(text.length * 0.4));
  return `${text} ${text.slice(0, extra)}`;
}

export function padMessages(value: unknown): unknown {
  if (typeof value === 'string') return padForLength(value);
  if (Array.isArray(value)) return value.map((item) => padMessages(item));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = padMessages(item);
    }
    return out;
  }
  return value;
}
