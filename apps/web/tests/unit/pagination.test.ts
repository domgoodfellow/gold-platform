import { describe, expect, it } from 'vitest';
import { pageHref, pageWindow, readPageParam } from '@/lib/route/pagination';
import { librarySourceHref, librarySourcesHref } from '@/lib/route/library';

/**
 * Page numbers in an address: what is accepted, what a link to another page keeps, and where a
 * page sits in the whole. The query decides what a page holds; these only read and write the address.
 */

describe('reading a page number', () => {
  it('accepts a whole number from 1', () => {
    expect(readPageParam('1')).toBe(1);
    expect(readPageParam('47')).toBe(47);
  });

  it('reads anything else as the first page', () => {
    for (const value of [undefined, '', '0', '-1', '2.5', '1e3', 'abc', ' 3', '3 ', '0x10', '99999999', ['2', '3']]) {
      expect(readPageParam(value as string | string[] | undefined)).toBe(1);
    }
  });
});

describe('a link to another page', () => {
  it('keeps every other parameter, in order and with repeated values', () => {
    expect(pageHref('/p', { q: 'a b', tag: ['x', 'y'], page: '3', view: 'all' }, 4)).toBe('/p?q=a+b&tag=x&tag=y&view=all&page=4');
    expect(pageHref('/p', new URLSearchParams('view=all&page=2&q=z'), 3)).toBe('/p?view=all&q=z&page=3');
  });

  it('writes the first page as no page at all, so it has one address', () => {
    expect(pageHref('/p', { page: '5' }, 1)).toBe('/p');
    expect(pageHref('/p', { q: 'x', page: '5' }, 1)).toBe('/p?q=x');
  });

  it('leaves out a parameter a submitted form sent empty, and keeps every one with a value', () => {
    expect(pageHref('/p', { q: '', provider: '', view: 'all', page: '2' }, 3)).toBe('/p?view=all&page=3');
    expect(pageHref('/p', new URLSearchParams('q=&tag=x&tag=&runs=2'), 1)).toBe('/p?tag=x&runs=2');
    expect(pageHref('/p', { q: '', sort: '' }, 1)).toBe('/p');
  });

  it('can land on a section and use another parameter name', () => {
    expect(pageHref('/p', { q: 'x' }, 2, { hash: 'resources' })).toBe('/p?q=x&page=2#resources');
    expect(pageHref('/p', { page: '9', runs: '2' }, 3, { param: 'runs' })).toBe('/p?page=9&runs=3');
  });
});

describe('where a page sits', () => {
  it('says which rows a page shows and whether there is a page either side', () => {
    expect(pageWindow({ page: 1, pageSize: 25, total: 1153 })).toEqual({ page: 1, pageCount: 47, first: 1, last: 25, total: 1153, hasPrevious: false, hasNext: true });
    expect(pageWindow({ page: 47, pageSize: 25, total: 1153 })).toEqual({ page: 47, pageCount: 47, first: 1151, last: 1153, total: 1153, hasPrevious: true, hasNext: false });
  });

  it('handles the edges: nothing, one row, exactly one page, one row over', () => {
    expect(pageWindow({ page: 1, pageSize: 25, total: 0 })).toMatchObject({ pageCount: 1, first: 0, last: 0, hasPrevious: false, hasNext: false });
    expect(pageWindow({ page: 1, pageSize: 25, total: 1 })).toMatchObject({ pageCount: 1, first: 1, last: 1, hasNext: false });
    expect(pageWindow({ page: 1, pageSize: 25, total: 25 })).toMatchObject({ pageCount: 1, first: 1, last: 25, hasNext: false });
    expect(pageWindow({ page: 2, pageSize: 25, total: 26 })).toMatchObject({ pageCount: 2, first: 26, last: 26, hasPrevious: true, hasNext: false });
  });

  it('keeps a page past either end inside the collection', () => {
    expect(pageWindow({ page: 99, pageSize: 25, total: 26 })).toMatchObject({ page: 2, first: 26, last: 26 });
    expect(pageWindow({ page: 0, pageSize: 25, total: 26 })).toMatchObject({ page: 1, first: 1, last: 25 });
  });
});

describe('Library source addresses', () => {
  it('carries the Sources page a source was opened from, and returns to it', () => {
    expect(librarySourceHref('org', 'r1')).toBe('/organizations/org/library/sources/r1');
    expect(librarySourceHref('org', 'r1', 3)).toBe('/organizations/org/library/sources/r1?page=3');
    expect(librarySourcesHref('org')).toBe('/organizations/org/library/sources');
    expect(librarySourcesHref('org', 3)).toBe('/organizations/org/library/sources?page=3');
  });
});
