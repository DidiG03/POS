import { describe, expect, it } from 'vitest';
import { cn } from './cn';

describe('cn', () => {
  it('keeps a token font size next to a colour', () => {
    expect(cn('text-ui', 'text-gray-100')).toBe('text-ui text-gray-100');
    expect(cn('text-2xs text-danger')).toBe('text-2xs text-danger');
  });

  it('lets a later token win over an earlier one of the same kind', () => {
    expect(cn('text-xs', 'text-ui')).toBe('text-ui');
    expect(cn('bg-danger-soft', 'bg-success-strong')).toBe('bg-success-strong');
    expect(cn('px-2.5', 'px-4')).toBe('px-4');
  });
});
