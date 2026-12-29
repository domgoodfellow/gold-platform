import { AREAS, currentSegment } from '@/lib/navigation/workspaces';
import { ADMINISTRATION_LABEL, platformSubpath } from '@/lib/navigation/administration';
import type { Viewing } from '@/lib/domain/assistant/questions';

/**
 * Where the person is, as far as the Agent may be told: the workspace they have open and, on a
 * record's own page, that record's id. Both come from the path alone — there is no separate
 * "selected record" state in this application, so this says nothing a URL does not.
 *
 * Used twice and it must be the same function: the Context popover shows what this returns, and
 * the server action re-derives it from the path it is sent (never from a label the browser
 * supplied) before anything reaches the answering side.
 */
export type AgentViewing = Viewing;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page's own title (`work/configuration/page.tsx`). */
export const WORK_TYPES_LABEL = 'Work types';

/** The contact list's URL filters, under the names the Agent's own contact filters have. */
const CONTACT_FILTERS = { q: 'search', contactType: 'contact_type', lifecycle: 'lifecycle', temperature: 'temperature', industry: 'industry', province: 'province', website: 'website' } as const;
/** Filters the Agent has no equal for. Left unsaid, it would act on more contacts than the person sees. */
const OTHER_CONTACT_FILTERS = ['companyId', 'stage', 'sourceStatus', 'added', 'archived'] as const;

function contactFilters(params: URLSearchParams, leads: boolean): Record<string, string> | undefined {
  if (OTHER_CONTACT_FILTERS.some((key) => params.get(key))) return undefined;
  // Enquiries are the Leads page's other view, and are not contacts.
  if (leads && ['view', 'status', 'campaign', 'attributed', 'from', 'to', 'handoff'].some((key) => params.get(key))) return undefined;
  const filters: Record<string, string> = {};
  for (const [param, name] of Object.entries(CONTACT_FILTERS)) { const value = params.get(param); if (value) filters[name] = value; }
  if (leads) filters.lifecycle = 'lead';
  else if (params.get('review') === '1') filters.needs_review = 'true';
  return filters;
}

export function resolveAgentViewing(pathname: string): AgentViewing {
  const address=new URL(pathname,'http://local.invalid');
  const administration=platformSubpath(address.pathname);
  if(administration!==null) {
    const segments=administration.split('/');
    const account=address.searchParams.get('account');
    const target=segments[0]==='organizations'&&UUID.test(segments[1]??'')?segments[1]:null;
    const accountId=account&&UUID.test(account)?account:null;
    return {workspace:ADMINISTRATION_LABEL,recordId:accountId??target,administration:{
      providerKey:segments[0]==='providers'&&/^[a-z][a-z0-9_]*$/.test(segments[1]??'')?segments[1]:null,
      accountId,targetOrganizationId:target,
    }};
  }
  // /organizations/{id}/{area route}/{record}. Area routes can span segments (crm/contacts), so the
  // longest registered route that prefixes the path names the area.
  const parts = pathname.split(/[?#]/)[0].split('/').filter(Boolean);
  const rest = parts.slice(2);
  // Work types is a page of Work, not an area of its own, and its selected type is `?type=`, not a
  // path segment. Named here so the Agent is told which page and which type, never a label from the page.
  if (rest[0] === 'work' && rest[1] === 'configuration' && rest.length === 2) {
    const type = address.searchParams.get('type');
    return { workspace: WORK_TYPES_LABEL, recordId: type && UUID.test(type) ? type : null, recordKind: 'Work type' };
  }
  const routeOf = (candidate: (typeof AREAS)[number]) => (candidate.route ?? candidate.segment).split('/');
  const byRoute = AREAS.filter((candidate) => routeOf(candidate).every((part, index) => rest[index] === part))
    .sort((a, b) => routeOf(b).length - routeOf(a).length)[0];
  const area = byRoute ?? AREAS.find((candidate) => candidate.segment === currentSegment(pathname));
  if (!area) return { workspace: null, recordId: null };

  const depth = byRoute ? routeOf(byRoute).length : 1;
  const record = rest[0] === 'support' && rest[1] === 'cases' ? rest[2] : rest[depth];
  const recordId = record && UUID.test(record) ? record : null;
  const list = !record && rest[0] === 'crm' && (rest[1] === 'contacts' || rest[1] === 'leads') ? contactFilters(address.searchParams, rest[1] === 'leads') : undefined;
  return { workspace: area.label, recordId, ...(list ? { contactFilters: list } : {}) };
}
