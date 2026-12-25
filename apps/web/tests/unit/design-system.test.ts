import { afterEach, describe, expect, it, vi } from 'vitest';
import { designProperties, resolveDesignSelection, VISUAL_PRESETS, type DesignSelection } from '@/lib/design-system';
import { isPublic } from '@/lib/route/access';

afterEach(() => vi.unstubAllEnvs());

describe('visual configuration admission and precedence', () => {
  it('retains legacy defaults when nothing is selected', () => {
    expect(designProperties({})).toEqual({});
    expect(resolveDesignSelection()).toEqual({});
  });
  it('personal explicit preferences win; absent fields inherit', () => {
    expect(resolveDesignSelection({ preset: 'layered', density: 'compact' }, { preset: undefined, density: 'comfortable', appearance: 'dark' })).toEqual({ preset: 'layered', density: 'comfortable', appearance: 'dark' });
  });
  it('never emits brand, status, CSS injection or unknown configuration values', () => {
    expect(designProperties({ preset: 'url(evil)', shape: '__proto__', density: 'calc(evil)', '--success': 'red' } as unknown as DesignSelection)).toEqual({});
    for (const preset of Object.keys(VISUAL_PRESETS) as (keyof typeof VISUAL_PRESETS)[]) {
      const properties = designProperties({ preset });
      expect(Object.keys(properties).some((key) => /success|danger|warning|accent-text|on-accent|font/.test(key))).toBe(false);
      expect(properties).toHaveProperty('--visual-radius');
      expect(properties).toHaveProperty('--visual-control-elevation');
    }
  });
  it('buttons are flat in Minimal and lifted in Layered and Expressive', () => {
    expect(designProperties({ preset: 'minimal' })).toMatchObject({ '--visual-control-elevation': 'none' });
    expect(designProperties({ preset: 'layered' })['--visual-control-elevation' as keyof object]).not.toBe('none');
    expect(designProperties({ preset: 'expressive' })['--visual-control-elevation' as keyof object]).not.toBe('none');
  });
  it('shape and density resolve independently of the preset', () => {
    expect(designProperties({ preset: 'expressive', shape: 'square', density: 'comfortable' })).toMatchObject({ '--visual-radius': '0.25rem', '--control-height': '2.75rem' });
  });
  it('admits only the exact gallery route in development and refuses it in production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(isPublic('/dev/design-system')).toBe(true);
    expect(isPublic('/dev/design-system/other')).toBe(false);
    // The sidebar fixture (no sign-in, no database) on the same terms.
    expect(isPublic('/dev/sidebar')).toBe(true);
    expect(isPublic('/dev/sidebar/other')).toBe(false);
    // The composition lab, the network lab, and the pages they preview in their frames.
    expect(isPublic('/dev/compositions')).toBe(true);
    expect(isPublic('/dev/compositions/preview')).toBe(true);
    expect(isPublic('/dev/compositions/network')).toBe(true);
    expect(isPublic('/dev/compositions/network/preview')).toBe(true);
    expect(isPublic('/dev/compositions/network/other')).toBe(false);
    expect(isPublic('/dev/compositions/other')).toBe(false);
    vi.stubEnv('NODE_ENV', 'production');
    expect(isPublic('/dev/design-system')).toBe(false);
    expect(isPublic('/dev/sidebar')).toBe(false);
    expect(isPublic('/dev/compositions')).toBe(false);
    expect(isPublic('/dev/compositions/preview')).toBe(false);
    expect(isPublic('/dev/compositions/network')).toBe(false);
    expect(isPublic('/dev/compositions/network/preview')).toBe(false);
  });
});
