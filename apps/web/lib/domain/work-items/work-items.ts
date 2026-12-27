import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { LIST_LIMIT, counted, type Counted } from '@/lib/domain/counted';
import {
  resolveCustom,
  type CustomInput,
  type CustomValues,
} from '@/lib/domain/fields/field-definitions';
import { parseWindow, type Window } from '@/lib/domain/scheduling/window';
import { requireActor } from '@/lib/domain/tenancy/actor';

/** A named reference on a work item — the customer, the place, or who is doing it. */
export type WorkItemRef = {
  id: string;
  label: string;
};

export type WorkItem = {
  id: string;
  title: string;
  sourceProposalId?: string | null;
  sourceProposalPosition?: number | null;
  /** The opportunity or the lead it began with; never both (ADR-076). */
  sourceOpportunityId?: string | null;
  sourceLeadId?: string | null;
  /** What kind of work this is. Scopes the statuses; nothing branches on it. */
  type: WorkItemRef & {
    /** Whether this kind of work occupies a scheduled time; Schedule controls follow it, never the window alone. */
    schedulable: boolean;
  };
  status: WorkItemRef;
  customer: WorkItemRef | null;
  location: WorkItemRef | null;
  /** Who takes part, by name. Zero, one or many; there is no "primary" one. Each takes part for the work item's one scheduled window. */
  resources: WorkItemRef[];
  /** What the work is about, as opposed to what it is done with. */
  asset: WorkItemRef | null;
  /** When this work occupies its resource, or null if it is not yet scheduled. */
  window: Window | null;
  /** Tenant-defined fields, governed by this organization's registry. */
  custom: CustomValues;
  createdAt: string;
};

const TITLE_MAX = 300;

// One string literal, not a concatenation: supabase-js parses the select at the type level
// and only sees a literal, so splitting it collapses the result type to GenericStringError[].
// Every embed is hinted with its constraint name because every reference is composite
// (organization_id, x_id) and the hint is what tells PostgREST which one to follow. The
// status hint names the three-column constraint, which carries type_id as well — a work item
// cannot sit in another type's status, and that is a database fact rather than a convention.
const WORK_ITEM_SELECT =
  'id, title, source_proposal_id, source_proposal_position, source_opportunity_id, source_inquiry_id, custom, created_at, scheduled_during, type:work_item_types!work_items_type_same_org!inner (id, name, schedulable), status:work_item_statuses!work_items_status_same_org_and_type!inner (id, name, releases_resource), customer:contacts!work_items_customer_same_org (id, name), location:locations!work_items_location_same_org (id, label), assignments:work_item_resource_assignments!work_item_resource_assignments_work_item_same_org (resource:resources!work_item_resource_assignments_resource_same_org (id, name)), assignment_filter:work_item_resource_assignments!work_item_resource_assignments_work_item_same_org (resource_id), asset:assets!work_items_asset_same_org (id, name)';

function one<T>(value: T | T[] | null): T | undefined {
  if (value === null) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

type AssignmentRow = {
  resource: { id: string; name: string } | { id: string; name: string }[] | null;
};

/** The resources on a work item, by name — read from the embedded assignments, never from a column. */
function resourcesOf(assignments: AssignmentRow[] | null): WorkItemRef[] {
  return (assignments ?? [])
    .flatMap((assignment) => {
      const resource = one(assignment.resource);
      return resource ? [{ id: resource.id, label: resource.name }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * The work items of one organization, optionally of one type, asset, location, or resource.
 *
 * Five real callers, which is why every filter is optional rather than required: a board shows
 * one type's work, "everything this business has recorded" is the other question anyone asks,
 * and an asset's, a location's or a resource's own record page each ask a version of a third —
 * what work has been done to this, at this, or by this. None is a speculative generalisation of
 * the others.
 *
 * The `organization_id` filter is an optimisation, not the boundary — RLS has already
 * restricted these rows, and every embedded row besides.
 */
export async function listWorkItems(
  db: Db,
  input: {
    organizationId: string;
    typeId?: string;
    assetId?: string;
    locationId?: string;
    resourceId?: string;
    resourceIds?: string[];
    customerId?: string;
    limit?: number;
    q?: string;
    statusId?: string;
    offset?: number;
    active?: boolean;
    scheduled?: boolean;
    unassigned?: boolean;
    within?: Window;
    ids?: string[];
    sort?: 'newest' | 'oldest' | 'title' | 'schedule';
  },
): Promise<Counted<WorkItem>> {
  let query = db
    .from('work_items')
    .select(WORK_ITEM_SELECT, { count: 'exact' })
    .eq('organization_id', input.organizationId);

  if (input.q?.trim()) query = query.ilike('title', `%${input.q.trim().replace(/[%_]/g, '').slice(0, 100)}%`);
  if (input.statusId) query = query.eq('status_id', input.statusId);
  if (input.ids) query = query.in('id', input.ids);
  if (input.active) query = query.eq('status.releases_resource', false);
  if (input.scheduled === true) query = query.not('scheduled_during', 'is', null);
  if (input.scheduled === false) query = query.is('scheduled_during', null).eq('type.schedulable', true);
  if (input.unassigned) query = query.is('assignment_filter', null).eq('type.schedulable', true);
  if (input.within) query = query.overlaps('scheduled_during', `[${input.within.startsAt},${input.within.endsAt})`);

  if (input.typeId) {
    query = query.eq('type_id', input.typeId);
  }
  if (input.assetId) {
    query = query.eq('asset_id', input.assetId);
  }
  if (input.resourceId) query = query.eq('assignment_filter.resource_id', input.resourceId).not('assignment_filter', 'is', null);
  if (input.resourceIds) query = query.in('assignment_filter.resource_id', input.resourceIds).not('assignment_filter', 'is', null);
  if (input.locationId) {
    query = query.eq('location_id', input.locationId);
  }
  if (input.customerId) {
    query = query.eq('customer_id', input.customerId);
  }

  const column = input.sort === 'title' ? 'title' : input.sort === 'schedule' ? 'scheduled_during' : 'created_at';
  const offset = Math.max(0, input.offset ?? 0);
  const limit = Math.max(1, Math.min(input.limit ?? LIST_LIMIT, 1000));
  const { data, error, count } = await query
    .order(column, { ascending: input.sort !== 'newest' && input.sort !== undefined, nullsFirst: false })
    .order('id', { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) {
    throw fromDatabaseError(error, 'work_items.list_failed');
  }

  return counted(
    (data ?? []).flatMap((row) => {
      const type = one(row.type);
      const status = one(row.status);
      // Neither can be absent — both columns are NOT NULL behind a foreign key — so this is
      // unreachable rather than defensive. Dropping the row is still better than rendering a
      // board column with no name if it ever becomes reachable.
      if (!type || !status) return [];

      const customer = one(row.customer);
      const location = one(row.location);
      const asset = one(row.asset);

      return [
        {
          id: row.id,
          title: row.title,
    sourceProposalId: row.source_proposal_id,
    sourceProposalPosition: row.source_proposal_position,
    sourceOpportunityId: row.source_opportunity_id,
    sourceLeadId: row.source_inquiry_id,
          type: { id: type.id, label: type.name, schedulable: type.schedulable },
          status: { id: status.id, label: status.name },
          customer: customer ? { id: customer.id, label: customer.name } : null,
          location: location ? { id: location.id, label: location.label } : null,
          resources: resourcesOf(row.assignments as AssignmentRow[] | null),
          asset: asset ? { id: asset.id, label: asset.name } : null,
          // the forward-only migration rule's boundary again: `supabase gen types` has no TypeScript for a Postgres range
          // and emits `unknown`. The cast is at the one place the value enters the domain, and
          // `parseWindow` treats anything it cannot read as "not scheduled" rather than trusting
          // the shape.
          window: parseWindow(row.scheduled_during as string | null),
          custom: (row.custom ?? {}) as CustomValues,
          createdAt: row.created_at,
        },
      ];
    }),
    count,
  );
}

/** One authoritative record read for detail surfaces that already know the work-item id. */
export async function getWorkItem(
  db: Db,
  input: { organizationId: string; workItemId: string },
): Promise<WorkItem | null> {
  const { data: row, error } = await db
    .from('work_items')
    .select(WORK_ITEM_SELECT)
    .eq('organization_id', input.organizationId)
    .eq('id', input.workItemId)
    .maybeSingle();
  if (error) throw fromDatabaseError(error, 'work_items.read_failed');
  if (!row) return null;

  const type = one(row.type);
  const status = one(row.status);
  if (!type || !status) return null;
  const customer = one(row.customer);
  const location = one(row.location);
  const asset = one(row.asset);
  return {
    id: row.id,
    title: row.title,
    sourceProposalId: row.source_proposal_id,
    sourceProposalPosition: row.source_proposal_position,
    sourceOpportunityId: row.source_opportunity_id,
    sourceLeadId: row.source_inquiry_id,
    type: { id: type.id, label: type.name, schedulable: type.schedulable },
    status: { id: status.id, label: status.name },
    customer: customer ? { id: customer.id, label: customer.name } : null,
    location: location ? { id: location.id, label: location.label } : null,
    resources: resourcesOf(row.assignments as AssignmentRow[] | null),
    asset: asset ? { id: asset.id, label: asset.name } : null,
    window: parseWindow(row.scheduled_during as string | null),
    custom: (row.custom ?? {}) as CustomValues,
    createdAt: row.created_at,
  };
}

/**
 * Record a unit of work.
 *
 * There is deliberately no check here that the status, customer, location and resource
 * belong to this organization. All four references are composite, so a work item naming
 * another tenant's anything is impossible to write down — a stronger guarantee than this
 * function could make, and one a direct PostgREST insert cannot skip.
 *
 * The type is not an argument. It follows from the status, and `create_work_item` derives it
 * under the caller's own RLS — an argument that must agree with another argument is an
 * argument that can disagree with it.
 */
export async function createWorkItem(
  db: Db,
  input: {
    organizationId: string;
    proposalId?: string;
    proposalPosition?: number;
    /** What it begins with; the contact then comes from that record, not from `customerId`. */
    origin?: { opportunityId: string } | { leadId: string };
    priceBookItemId?: string;
    quantity?: number;
    title: string;
    statusId: string;
    customerId?: string | null;
    locationId?: string | null;
    /** Who is on it from the start. Allowed to whoever raises the job, for this job only; changing it later is scheduling's. */
    resourceIds?: string[];
    assetId?: string | null;
    /** Raw form values keyed by field key. Coerced and checked against the registry here. */
    custom?: CustomInput;
  },
): Promise<string> {
  await requireActor(db);

  const title = input.title.trim();
  if (title.length === 0) {
    throw new DomainError('A work item needs a title.', 'work_items.title_required');
  }
  if (title.length > TITLE_MAX) {
    throw new DomainError(
      `That title is longer than ${TITLE_MAX} characters.`,
      'work_items.title_too_long',
    );
  }

  if (!input.statusId) {
    throw new DomainError('A work item needs a status.', 'work_items.status_required');
  }

  const custom = await resolveCustom(db, {
    organizationId: input.organizationId,
    entityType: 'work_item',
    custom: input.custom,
  });

  if (input.proposalId) {
    const { data, error } = await db.rpc('create_work_from_proposal', {
      p_organization_id: input.organizationId, p_proposal_id: input.proposalId, p_position: input.proposalPosition!, p_title: title, p_status_id: input.statusId,
      p_location_id: (input.locationId || null) as string, p_resource_ids: (input.resourceIds ?? null) as string[], p_asset_id: (input.assetId || null) as string, p_custom: custom,
    });
    if (error) throw fromDatabaseError(error, 'work_items.proposal_delivery_failed');
    return data;
  }
  if (input.origin) {
    const { data, error } = await db.rpc('create_work_from_origin', {
      p_organization_id: input.organizationId,
      p_opportunity_id: ('opportunityId' in input.origin ? input.origin.opportunityId : null) as string,
      p_inquiry_id: ('leadId' in input.origin ? input.origin.leadId : null) as string,
      p_title: title, p_status_id: input.statusId, p_location_id: (input.locationId || null) as string,
      p_resource_ids: (input.resourceIds ?? null) as string[], p_asset_id: (input.assetId || null) as string, p_custom: custom,
      p_item_id: input.priceBookItemId, p_quantity: input.quantity ?? 1,
    });
    if (error?.code === 'GD055') throw new DomainError('That item is retired and is no longer sold.', 'work_items.item_retired');
    if (error) throw fromDatabaseError(error, 'work_items.origin_failed');
    return data;
  }
  const { data, error } = await db.rpc(input.priceBookItemId ? 'create_work_from_service' : 'create_work_item', {
    ...(input.priceBookItemId ? { p_item_id: input.priceBookItemId, p_quantity: input.quantity ?? 1 } : {}),
    p_organization_id: input.organizationId,
    p_title: title,
    p_status_id: input.statusId,
    // A select that submits "" means "not set". Empty string is not a uuid, so this must
    // become null before it reaches Postgres rather than after.
    p_customer_id: (input.customerId || null) as string,
    p_location_id: (input.locationId || null) as string,
    p_resource_ids: (input.resourceIds ?? null) as string[],
    p_asset_id: (input.assetId || null) as string,
    p_custom: custom,
  });

  if (error) {
    if (error.code === '22023') throw new DomainError(error.message, 'work_items.type_unavailable');
    if (error.code === 'GD055') throw new DomainError('That item is retired and is no longer sold.', 'work_items.item_retired');
    // 23503 is a composite reference refusing something that is not in this organization.
    // From the caller's position that row does not exist, so the message says so rather than
    // hinting that it exists somewhere else.
    if (error.code === '23503') {
      throw new DomainError(
        'No such status, customer, location, resource or asset here.',
        'work_items.reference_not_found',
      );
    }
    if (error.code === '42501') {
      throw new DomainError('You cannot add work items here.', 'work_items.forbidden');
    }
    if (error.code === '23514') {
      throw fromDatabaseError(error, 'work_items.custom_invalid');
    }
    throw fromDatabaseError(error, 'work_items.create_failed');
  }

  return data;
}

/**
 * Correct a work item's details.
 *
 * **What this deliberately cannot touch is the whole design.** Not `status_id`, which is
 * `work_item.transition` and is validated against the tenant's configured transitions.
 * Not `resource_id` or `scheduled_during`, which is `work_item.schedule` and lands on the
 * exclusion constraint. Not `type_id` at any price: changing a type strands the status
 * the job is in, and the status-belongs-to-its-type constraint's three-column reference exists so that mismatch cannot be written
 * down at all. `create_work_item` derives the type from the status precisely so nobody ever
 * holds both, and this keeps that true for the rest of the job's life.
 *
 * The column grant in the migration is what enforces that, not this comment — the same three
 * lanes are re-checked per column by `app.check_work_item_update_capability`, because a
 * policy sees the old row or the new one but never both.
 *
 * A null reference is a real edit rather than an omission: a job attached to the wrong
 * customer has to be detachable, so these are passed through rather than merged with what is
 * already stored.
 */
export async function updateWorkItem(
  db: Db,
  input: {
    organizationId: string;
    id: string;
    title: string;
    customerId?: string | null;
    locationId?: string | null;
    assetId?: string | null;
    /** Raw form values keyed by field key. Coerced and checked against the registry here. */
    custom?: CustomInput;
  },
): Promise<void> {
  await requireActor(db);

  const title = input.title.trim();
  if (title.length === 0) {
    throw new DomainError('A work item needs a title.', 'work_items.title_required');
  }
  if (title.length > TITLE_MAX) {
    throw new DomainError(
      `That title is longer than ${TITLE_MAX} characters.`,
      'work_items.title_too_long',
    );
  }

  // Re-checked here for the message rather than the guarantee: `app.check_custom_fields` is
  // the guarantee, and it fires on this update because `custom` is in the SET list.
  const custom = await resolveCustom(db, {
    organizationId: input.organizationId,
    entityType: 'work_item',
    custom: input.custom,
  });

  const { error } = await db.rpc('update_work_item', {
    p_id: input.id,
    p_title: title,
    p_customer_id: (input.customerId || null) as string,
    p_location_id: (input.locationId || null) as string,
    p_asset_id: (input.assetId || null) as string,
    p_custom: custom,
  });

  if (error) {
    if (error.code === '23503') {
      throw new DomainError(
        'No such customer, location or asset here.',
        'work_items.reference_not_found',
      );
    }
    if (error.code === '42501') {
      throw new DomainError('You cannot edit work items here.', 'work_items.forbidden');
    }
    if (error.code === '23514') {
      throw fromDatabaseError(error, 'work_items.custom_invalid');
    }
    throw fromDatabaseError(error, 'work_items.update_failed');
  }
}
