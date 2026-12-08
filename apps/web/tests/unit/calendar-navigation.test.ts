import {describe,it,expect} from 'vitest';
import {calendarWorkspace} from '@/lib/application/calendar/navigation';
describe('shared Calendar URLs',()=>{
 it('validates workspace provenance',()=>{
  expect(calendarWorkspace('crm')).toBe('crm');expect(calendarWorkspace('platform')).toBeUndefined();
 });
});
