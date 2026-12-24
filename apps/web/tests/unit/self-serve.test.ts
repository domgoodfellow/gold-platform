import { describe, expect, it } from 'vitest';
import { planIncludesOffering } from '@/lib/marketing/content';

describe('a product page’s plans', () => {
  it('are the plans that include every catalogue product the product depends on', () => {
    const offering = { catalogue: ['comms.voice.browser_dialer', 'sales.pipeline.deals'] };
    expect(planIncludesOffering({ products: [{ key: 'comms' }, { key: 'sales' }, { key: 'finance' }] }, offering)).toBe(true);
    expect(planIncludesOffering({ products: [{ key: 'comms' }] }, offering)).toBe(false);
  });
});
