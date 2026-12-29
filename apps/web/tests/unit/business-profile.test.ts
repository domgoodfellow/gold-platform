import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { businessLabel, RENAMABLE_PAGES, type BusinessProfile } from '@/lib/domain/tenancy/business-profile';
import { workspaceNavigation } from '@/lib/navigation/shell';
import { businessDestinations, projectBusinessNavigation } from '@/lib/application/shell/business-navigation';
import { ALL_CAPABILITIES } from '@/lib/domain/tenancy/capabilities';
import { AREAS } from '@/lib/navigation/workspaces';
const profile:BusinessProfile={revision:1,nouns:{customer:{singular:'Patient',plural:'Patients'}},navigation:['customers','calls','calendar'],labels:{calls:'Phone desk',work:'Appointments',sales:'Relationship overview',finance:'Money overview'}};
describe('business vocabulary and navigation',()=>{
  it('resolves authored headings and actions while preserving other text',()=>{
    expect(businessLabel(profile,'Customers')).toBe('Patients');
    expect(businessLabel(profile,'New customer')).toBe('New patient');
    expect(businessLabel(profile,'Dialer')).toBe('Phone desk');
    expect(businessLabel(profile,'Customer Jane')).toBe('Customer Jane');
    expect(businessLabel(null,'Customers')).toBe('Customers');
  });
  it('keeps actual workspace groups and applies vocabulary inside their context', () => {
    const input = { organizationId: '11111111-1111-4111-8111-111111111111', enabledModules: new Set(['reception']), featureAvailability: new Set(AREAS.flatMap(area => area.featureKeys ?? [])), capabilities: new Set(ALL_CAPABILITIES), schedulableWork: true };
    const sections = projectBusinessNavigation(input, profile);
    expect(sections.map(section => section.key)).toEqual(['home', 'library', 'workspaces']);
    const workspaces = sections.find(section => section.key === 'workspaces')!.items;
    expect(workspaces.map(item => item.label)).toEqual(['CRM', 'Communications', 'Marketing', 'Support', 'Work', 'Finance', 'Automations', 'AI', 'Studio']);
    expect(sections.flatMap(section => section.items).map(item => item.key)).not.toEqual(expect.arrayContaining(['customers', 'calls', 'finance-invoices']));
    expect(workspaceNavigation(sections, '/organizations/11111111-1111-4111-8111-111111111111/crm/contacts')!.sections[0].items.find(item => item.key === 'customers')!.label).toBe('Patients');
    expect(workspaceNavigation(sections, '/organizations/11111111-1111-4111-8111-111111111111/calls')!.sections[0].items.find(item => item.key === 'calls')!.label).toBe('Phone desk');
    expect(workspaceNavigation(sections, '/organizations/11111111-1111-4111-8111-111111111111/finance/invoices')!.workspace.label).toBe('Finance');
    const destinations = businessDestinations(input);
    expect(destinations.filter(item => item.key === 'calendar')).toHaveLength(1);
    expect(destinations.find(item => item.key === 'customers')!.workspace).toBe('CRM');
    expect(destinations.find(item => item.key === 'calls')!.workspace).toBe('Communications');
    const restricted = projectBusinessNavigation({ ...input, capabilities: new Set() }, profile);
    expect(restricted.find(section => section.key === 'workspaces')!.items.flatMap(item => item.destinations ?? []).map(item => item.key)).not.toContain('calls');
  });
  it('renames pages and never reorders them, whatever order an older profile saved (ADR-081)',()=>{
    const input={organizationId:'org',enabledModules:new Set(['reception']),featureAvailability:new Set(AREAS.flatMap(area=>area.featureKeys??[])),capabilities:new Set(ALL_CAPABILITIES)};
    const sections=projectBusinessNavigation(input,{...profile,navigation:['opportunity-pipeline','customers'],labels:{'workspace-dashboard':'Old overview'}});
    const crm=sections.flatMap(section=>section.items).find(item=>item.key==='workspace-crm')!;
    expect(crm.destinations?.map(item=>item.key)).toEqual(['workspace-dashboard','customers','crm-leads','opportunity-pipeline']);
    expect(crm.destinations?.[0].label).toBe('Dashboard');
  });
  it('offers names only for pages the database accepts one for', () => {
    const sql = readFileSync(fileURLToPath(new URL('../../../../supabase/migrations/20261022000093_profile_conflict_responses.sql', import.meta.url)), 'utf8');
    const accepted = new Set([.../v_keys constant text\[\] := array\[([^\]]+)\]/.exec(sql)![1].matchAll(/'([^']+)'/g)].map((match) => match[1]));
    for (const key of RENAMABLE_PAGES) expect(accepted, key).toContain(key);
  });

});
