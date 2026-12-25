/** A table's spoken name: "T7, Ordered, last change 5 minutes ago". */
export function floorTableA11yName(opts: {
  label: string;
  /** The table's state in words. */
  status: string;
  detail?: string | null;
}): string {
  const label = String(opts.label || '').trim() || 'Table';
  const detail = String(opts.detail || '')
    .replace(/^[\s·•]+/, '')
    .trim();
  return [label, opts.status, detail].filter(Boolean).join(', ');
}
