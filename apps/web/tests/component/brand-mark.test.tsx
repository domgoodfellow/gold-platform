// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BrandMark, scopeMarkIds } from '@/components/display/brand-mark';
import { GENERATED_APP_MARKS, GENERATED_MARKS } from '@/features/administration/brand/marks.generated';

/**
 * Vendor marks carry fixed ids for their gradients and clip paths. A page that shows one mark more
 * than once (a vendor's resources in a list, or a table and its cards) must still give every copy
 * its own, or each copy draws with the first one's, and draws flat where that first one is hidden.
 */

afterEach(cleanup);

const marks = Object.entries({ ...GENERATED_MARKS, ...GENERATED_APP_MARKS });
const referencing = marks.filter(([, mark]) => /url\(#|href="#/.test(mark.body));

function references(svg: Element): string[] {
  return [...svg.querySelectorAll('*')].flatMap((element) => [...element.attributes]
    .flatMap((attribute) => [...attribute.value.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1]!)
      .concat(/href$/.test(attribute.name) && attribute.value.startsWith('#') ? [attribute.value.slice(1)] : [])));
}

describe('a vendor mark shown more than once', () => {
  it('has marks that reference their own ids, so the case is real', () => {
    expect(referencing.length).toBeGreaterThan(0);
  });

  it('gives every copy its own ids, and every reference points inside its own copy', () => {
    for (const [key, mark] of referencing) {
      const { container } = render(<>{[0, 1, 2].map((copy) => <BrandMark key={copy} label={key} mark={mark} size="small" />)}</>);
      const ids = [...container.querySelectorAll('[id]')].map((element) => element.id);
      expect(new Set(ids).size, key).toBe(ids.length);
      for (const svg of container.querySelectorAll('svg')) {
        const own = new Set([...svg.querySelectorAll('[id]')].map((element) => element.id));
        for (const id of references(svg)) expect(own.has(id), `${key} → #${id}`).toBe(true);
      }
      cleanup();
    }
  });

  it('leaves a mark with no ids exactly as it was, and a reference to an id it does not declare alone', () => {
    const plain = '<path d="M0 0h1v1z" fill="#000"/>';
    expect(scopeMarkIds(plain, '_r_1_')).toBe(plain);
    expect(scopeMarkIds('<linearGradient id="a"/><path fill="url(#a)"/><use href="#elsewhere"/>', '«r2»'))
      .toBe('<linearGradient id="a-r2"/><path fill="url(#a-r2)"/><use href="#elsewhere"/>');
  });
});
