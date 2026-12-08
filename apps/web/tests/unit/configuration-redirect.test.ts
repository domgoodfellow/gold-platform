import { describe, expect, it } from 'vitest';
import { configurationRedirectHref } from '@/lib/route/configuration-redirect';
describe('configuration redirects', () => {
 it('keeps repeated query values and encodes arbitrary values', () => expect(configurationRedirectHref('tenant','comms/configuration/calling',{filter:['a','b'],q:'a&b',omit:undefined})).toBe('/organizations/tenant/comms/configuration/calling?filter=a&filter=b&q=a%26b'));
});
