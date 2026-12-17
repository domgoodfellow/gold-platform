import { describe, expect, it } from 'vitest';
import {
  DRAWER_MAX_WIDTH,
  DRAWER_MIN_WIDTH,
  DRAWER_SIZES,
  MIN_PAGE_WIDTH,
  PREFERRED_PAGE_WIDTH,
  keyboardInset,
  resolveDrawerGeometry,
  shouldCollapseSidebar,
  supportedDrawerWidth,
  type DrawerGeometryInput,
} from '@/components/panels/drawer-geometry';

const base: DrawerGeometryInput = { layout: 'docked', available: 1224, size: 'standard', width: null, expanded: false, phone: 'sheet' };
const at = (input: Partial<DrawerGeometryInput>) => resolveDrawerGeometry({ ...base, ...input });

/** Content-area widths: the viewport less the sidebar (288 expanded, 56 as its icon rail) and a docked Agent (380). */
const area = {
  '1280 expanded': 992,
  '1280 collapsed': 1224,
  '1440 expanded': 1152,
  '1440 collapsed': 1384,
  '1720 expanded + Agent': 1052,
  '1920 collapsed': 1864,
};
/** What collapsing an expanded sidebar to its icon rail gives the content area. */
const GAIN = 232;

describe('drawer sizes', () => {
  it('names four preferred widths, standard being every existing drawer’s width', () => {
    expect(DRAWER_SIZES).toEqual({ compact: 360, standard: 448, wide: 640, expanded: 800 });
  });

  it('docks each size at its preferred width where the page keeps its preferred width', () => {
    for (const size of ['compact', 'standard', 'wide', 'expanded'] as const) {
      expect(at({ size, available: area['1920 collapsed'] })).toMatchObject({ presentation: 'docked', width: DRAWER_SIZES[size] });
    }
  });

  it('at its own size, narrows to leave the page its preferred width, but not below the narrowest dock', () => {
    // 1440, sidebar expanded: a standard drawer fits beside a 704px page.
    expect(at({ available: area['1440 expanded'] })).toMatchObject({ presentation: 'docked', width: 448 });
    // A wide one gives way to the page: 1152 − 640.
    expect(at({ size: 'wide', available: area['1440 expanded'] })).toMatchObject({ presentation: 'docked', width: area['1440 expanded'] - PREFERRED_PAGE_WIDTH });
    // Where even that would be narrower than a usable dock, it docks at 360 and the page takes what is left (at least 480).
    expect(at({ size: 'wide', available: area['1280 expanded'] })).toMatchObject({ presentation: 'docked', width: 360 });
    expect(area['1280 expanded'] - 360).toBeGreaterThanOrEqual(MIN_PAGE_WIDTH);
  });

  it('keeps a width the person chose while the page still has its minimum', () => {
    expect(at({ width: 700, available: area['1440 collapsed'] }).width).toBe(700);
    expect(at({ width: 950, available: area['1440 collapsed'] }).width).toBe(area['1440 collapsed'] - MIN_PAGE_WIDTH);
  });

  it('overlays when docking would leave the page narrower than its minimum', () => {
    const geometry = at({ available: 820 });
    expect(geometry.presentation).toBe('overlay');
    expect(geometry.width).toBe(448);
  });

  it('always overlays between 768 and 1279, no wider than the content area', () => {
    expect(at({ layout: 'overlay', available: 720 })).toMatchObject({ presentation: 'overlay', width: 448 });
    expect(at({ layout: 'overlay', available: 720, size: 'expanded' })).toMatchObject({ presentation: 'overlay', width: 720 });
  });

  it('a dragged width replaces the preferred one, within the bounds', () => {
    expect(at({ width: 700 }).width).toBe(700);
    expect(at({ width: 100 }).width).toBe(DRAWER_MIN_WIDTH);
    expect(at({ width: 5000, available: 4000 }).width).toBe(DRAWER_MAX_WIDTH);
    expect(at({}).bounds).toEqual({ min: DRAWER_MIN_WIDTH, max: base.available - MIN_PAGE_WIDTH });
  });

  it('never grows past what the drawer asked for when more room appears', () => {
    expect(at({ available: 4000 }).width).toBe(448);
    expect(at({ width: 520, available: 4000 }).width).toBe(520);
  });

  it('expands over the whole content area, with no resize bounds', () => {
    expect(at({ expanded: true })).toEqual({ presentation: 'expanded', width: base.available, bounds: null });
    expect(at({ expanded: true, layout: 'overlay', available: 720 })).toMatchObject({ presentation: 'expanded', width: 720 });
  });

  it('is a bottom sheet on a phone unless the drawer asks for fullscreen or is expanded', () => {
    expect(at({ layout: 'phone', available: 390 })).toEqual({ presentation: 'sheet', width: null, bounds: null });
    expect(at({ layout: 'phone', available: 390, phone: 'fullscreen' }).presentation).toBe('fullscreen');
    expect(at({ layout: 'phone', available: 390, expanded: true }).presentation).toBe('fullscreen');
  });
});

describe('collapsing the sidebar for a drawer', () => {
  const collapse = (input: Partial<DrawerGeometryInput> & { gain?: number }) => shouldCollapseSidebar({ ...base, gain: GAIN, ...input });

  it('does not collapse when the drawer already fits beside a page of the preferred width', () => {
    expect(collapse({ available: area['1440 expanded'] })).toBe(false);
    expect(collapse({ available: area['1920 collapsed'], size: 'wide' })).toBe(false);
  });

  it('collapses at 1280 for a standard drawer, which then docks at its own width beside a wider page', () => {
    expect(collapse({ available: area['1280 expanded'] })).toBe(true);
    expect(resolveDrawerGeometry({ ...base, available: area['1280 expanded'] + GAIN })).toMatchObject({ presentation: 'docked', width: 448 });
  });

  it('collapses at 1440 for a wide or resized drawer instead of narrowing it or the page', () => {
    expect(collapse({ available: area['1440 expanded'], size: 'wide' })).toBe(true);
    expect(collapse({ available: area['1440 expanded'], width: 700 })).toBe(true);
    expect(resolveDrawerGeometry({ ...base, size: 'wide', available: area['1440 expanded'] + GAIN }).width).toBe(640);
  });

  it('collapses at 1720 with Agent docked, where a standard drawer would leave the page under its preferred width', () => {
    expect(collapse({ layout: 'wide', available: area['1720 expanded + Agent'] })).toBe(true);
  });

  it('never collapses an already collapsed sidebar, an expanded drawer, or below desktop', () => {
    expect(collapse({ available: area['1280 expanded'], gain: 0 })).toBe(false);
    expect(collapse({ available: area['1280 expanded'], expanded: true })).toBe(false);
    expect(collapse({ layout: 'overlay', available: 700 })).toBe(false);
    expect(collapse({ layout: 'phone', available: 390 })).toBe(false);
  });

  it('does not collapse when even the collapsed area could not dock the drawer', () => {
    expect(collapse({ available: 500, gain: 100 })).toBe(false);
  });
});

describe('remembered widths', () => {
  it('accepts only a stored width within the drawer’s range', () => {
    expect(supportedDrawerWidth('512')).toBe(512);
    expect(supportedDrawerWidth(512.4)).toBe(512);
    for (const bad of [null, undefined, '', 'wide', 'NaN', '-40', '12', '5000', String(DRAWER_MAX_WIDTH + 1), {}]) expect(supportedDrawerWidth(bad)).toBeNull();
  });
});

describe('keyboard inset', () => {
  it('is the part of the layout viewport the visual viewport no longer shows', () => {
    expect(keyboardInset(844, 844, 0)).toBe(0);
    expect(keyboardInset(844, 508, 0)).toBe(336);
    expect(keyboardInset(844, 508, 20)).toBe(316);
    expect(keyboardInset(844, 900, 0)).toBe(0);
  });
});
