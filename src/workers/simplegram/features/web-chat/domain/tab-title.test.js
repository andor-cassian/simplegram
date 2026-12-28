import { describe, expect, it } from 'vitest';
import { tabTitle } from './tab-title.js';

describe('tabTitle', () => {
  it('joins lines and spaces', () => {
    expect(tabTitle(' Hello\n\n  there ')).toBe('Hello there');
  });

  it('cuts long text without breaking an emoji', () => {
    expect(tabTitle('a'.repeat(200))).toHaveLength(80);
    expect(tabTitle(`${'a'.repeat(79)}🚀`)).toBe('a'.repeat(79));
  });

  it.each([undefined, '', '  '])('has no title for %j', (text) => {
    expect(tabTitle(text)).toBeNull();
  });
});
