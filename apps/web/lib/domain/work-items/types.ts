import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import type { BookingPolicy } from '@/lib/domain/booking/policy';
import { createWorkItemStatus, updateWorkItemStatus } from '@/lib/domain/work-items/statuses';
import { createWorkItemTransition } from '@/lib/domain/work-items/transitions';

/**
 * What kind of work this is, in the tenant's own vocabulary.
 *
 * Nothing in this file — or anywhere else — branches on which type a work item has. A type
 * scopes which statuses apply and which moves between them are legal, and that is the whole
 * of it. `domain-model.md` claims a job, service call, inspection, delivery, installation,
 * booking and appointment are one table with different configuration; a `switch` on a type
 * name is that claim being quietly abandoned.
 */
export type WorkItemType = {
  id: string;
  name: string;
  /**
   * Whether work of this kind occupies a scheduled time — the business's own declaration of the
   * shape of its work. Not whether it is publicly bookable (bookable implies it; never the
   * reverse), not whether any is scheduled now, and never inferred from resources or bookings.
   */
  schedulable: boolean;
  archivedAt?: string | null;
};

const NAME_MAX = 64;

/**
 * The types this organization has defined, by name.
 *
 * Ordered by name rather than by a stored position, because a list of types is a picker and
 * has no left-to-right meaning — unlike a board, where the order of the columns *is* the
 * process.
 */
export async function listWorkItemTypes(
  db: Db,
  input: { organizationId: string; includeArchived?: boolean },
): Promise<WorkItemType[]> {
  let query = db
    .from('work_item_types')
    .select('id, name, schedulable, archived_at')
    .eq('organization_id', input.organizationId)
    .order('name', { ascending: true });
  if (!input.includeArchived) query = query.is('archived_at', null);
  const { data, error } = await query;

  if (error) {
    throw fromDatabaseError(error, 'work_item_types.list_failed');
  }

  return (data ?? []).map((row) => ({ id: row.id, name: row.name, schedulable: row.schedulable, archivedAt: row.archived_at }));
}

export async function retireWorkItemType(db: Db, typeId: string, archived: boolean): Promise<void> {
  await requireActor(db);
  const { error } = await db.rpc('archive_work_item_type', { p_type_id: typeId, p_archived: archived });
  if (error) throw fromDatabaseError(error, 'work_item_types.archive_failed');
}

export async function deleteUnusedWorkType(db: Db, typeId: string): Promise<void> {
  await requireActor(db);
  const { error } = await db.rpc('delete_unused_work_type', { p_type_id: typeId });
  if (error) throw fromDatabaseError(error, 'work_item_types.delete_failed');
}

/**
 * The three stages a kind of work made by hand starts with, so it is never empty: Booked, In
 * progress and Done, with Booked → In progress → Done and Booked → Done. Done counts as done and
 * frees the resource. They are ordinary stages; the business renames or deletes them freely.
 */
export const STARTER_STAGES = ['Booked', 'In progress', 'Done'] as const;

/**
 * **The business states whether this work is scheduled, every time — there is no default.** The
 * platform does not answer *does this business schedule* from its name, its resources or what it
 * has booked, so the argument is required here and the column has no default in the database.
 *
 * `withStarterStages` adds `STARTER_STAGES`. The hand-made path (Work configuration) asks for
 * them; a caller that writes its own stages straight after (a reviewed setup, a test) does not.
 * Each stage is its own call, so a failure part-way leaves a type with fewer stages, which the
 * owner completes in Work configuration like any other.
 */
export async function createWorkItemType(
  db: Db,
  input: { organizationId: string; name: string; schedulable: boolean; withStarterStages?: boolean },
): Promise<string> {
  await requireActor(db);

  const name = input.name.trim();
  if (name.length === 0) {
    throw new DomainError('A type needs a name.', 'work_item_types.name_required');
  }
  if (name.length > NAME_MAX) {
    throw new DomainError(
      `That name is longer than ${NAME_MAX} characters.`,
      'work_item_types.name_too_long',
    );
  }

  const { data, error } = await db.rpc('create_work_item_type', {
    p_organization_id: input.organizationId,
    p_name: name,
    p_schedulable: input.schedulable,
  });

  if (error) {
    if (error.code === '23505') {
      throw new DomainError(
        `A type called ${name} already exists here.`,
        'work_item_types.name_taken',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot change kinds of work.',
        'work_item_types.forbidden',
      );
    }
    throw fromDatabaseError(error, 'work_item_types.create_failed');
  }

  if (input.withStarterStages) await writeStarterStages(db, { organizationId: input.organizationId, typeId: data });

  return data;
}

async function writeStarterStages(db: Db, input: { organizationId: string; typeId: string }): Promise<void> {
  const [booked, inProgress, done] = await Promise.all(STARTER_STAGES.map((stage, position) =>
    createWorkItemStatus(db, { organizationId: input.organizationId, typeId: input.typeId, name: stage, position })));
  for (const [from, to] of [[booked, inProgress], [inProgress, done], [booked, done]]) {
    await createWorkItemTransition(db, { organizationId: input.organizationId, typeId: input.typeId, fromStatusId: from, toStatusId: to });
  }
  await updateWorkItemStatus(db, { id: done, name: STARTER_STAGES[2], position: 2, releasesResource: true, marksComplete: true });
}

/**
 * Gives a type that has no stages the same three a new type starts with. Refused once the type has
 * any stage, so it never adds a second Booked beside stages the business chose itself.
 */
export async function addStarterStages(db: Db, input: { organizationId: string; typeId: string }): Promise<void> {
  await requireActor(db);
  const { count, error } = await db
    .from('work_item_statuses')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', input.organizationId)
    .eq('type_id', input.typeId);
  if (error) throw fromDatabaseError(error, 'statuses.list_failed');
  if ((count ?? 0) > 0) throw new DomainError('This type already has stages.', 'work_item_types.has_stages');
  await writeStarterStages(db, input);
}

/**
 * Rename a type.
 *
 * Nothing moves. Every status, transition and work item references the type by id, so a
 * business that decides "Callout" was always really "Service visit" changes one row and no
 * job notices — which is what the tenant-vocabulary rule buys by making the tenant's word data rather than an enum.
 */
export async function renameWorkItemType(
  db: Db,
  input: { id: string; name: string },
): Promise<void> {
  await requireActor(db);

  const name = input.name.trim();
  if (name.length === 0) {
    throw new DomainError('A type needs a name.', 'work_item_types.name_required');
  }
  if (name.length > NAME_MAX) {
    throw new DomainError(
      `That name is longer than ${NAME_MAX} characters.`,
      'work_item_types.name_too_long',
    );
  }

  const { error } = await db.rpc('rename_work_item_type', { p_id: input.id, p_name: name });

  if (error) {
    if (error.code === '23505') {
      throw new DomainError(
        `A type called ${name} already exists here.`,
        'work_item_types.name_taken',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot change kinds of work.',
        'work_item_types.forbidden',
      );
    }
    throw fromDatabaseError(error, 'work_item_types.update_failed');
  }
}

/**
 * Whether this organization has declared any kind of work that is scheduled — **the one answer**
 * Schedule, Resources, Locations, Field Home and setup all ask. It is read from the declaration
 * itself, never from how many jobs, resources, locations or bookings exist: a business that
 * schedules and has not yet booked anything still schedules.
 */
export async function hasSchedulableWork(
  db: Db,
  input: { organizationId: string },
): Promise<boolean> {
  const { data, error } = await db
    .from('work_item_types')
    .select('id')
    .eq('organization_id', input.organizationId)
    .eq('schedulable', true)
    .limit(1);

  if (error) {
    throw fromDatabaseError(error, 'work_item_types.schedulable_read_failed');
  }

  return (data ?? []).length > 0;
}

/**
 * Declare whether work of this type is scheduled.
 *
 * Turning it off is refused by the database while any item of the type holds a scheduled window
 * (`app.check_type_has_no_scheduled_work`), and while the type is publicly bookable
 * (`work_item_types_bookable_is_schedulable`) — this only turns each into a sentence. Nothing is
 * unscheduled or unpublished on the caller's behalf.
 */
export async function setWorkItemTypeSchedulable(
  db: Db,
  input: { id: string; schedulable: boolean },
): Promise<void> {
  await requireActor(db);

  const { error } = await db.rpc('set_work_item_type_schedulable', {
    p_id: input.id,
    p_schedulable: input.schedulable,
  });

  if (error) {
    if (error.code === 'GD006') {
      throw new DomainError(
        'This work type still has scheduled work. Unschedule those items before turning scheduling off.',
        'work_item_types.has_scheduled_work',
      );
    }
    if (error.code === 'GD009') {
      throw new DomainError(
        'This work type still needs resources. Remove the resource requirements before turning scheduling off.',
        'work_item_types.has_requirements',
      );
    }
    if (error.code === '23514') {
      throw new DomainError(
        'This work type is open for public booking, which needs it to be scheduled. Withdraw its booking first.',
        'work_item_types.is_bookable',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot change kinds of work.',
        'work_item_types.forbidden',
      );
    }
    throw fromDatabaseError(error, 'work_item_types.scheduling_failed');
  }
}

/**
 * What one type publishes, or null when it publishes nothing.
 *
 * **A second reader rather than columns added to `listWorkItemTypes`, and deliberately.** That
 * function answers *what kinds of work does this business have* — it is the board's picker and
 * the job form's dropdown, and it is called on screens that have nothing to do with the public
 * page. Widening it would put three booking columns into every one of those, and
 * `outstandingModuleSetup` already reads the table directly rather than use it, for exactly
 * this reason.
 *
 * It reads one type because the screen configures one at a time.
 */
export type TypeBooking = {
  statusId: string;
  durationMinutes: number;
  priceItemId: string | null;
  /** A form of this business the public booking asks, or null when it asks nothing. */
  intakeFormId: string | null;
  /** The booking policy, as the configuration screen edits it. `getEffectiveBookingPolicy` is the reader everything else uses. */
  policy: BookingPolicy;
};

export async function getTypeBooking(
  db: Db,
  input: { organizationId: string; typeId: string },
): Promise<TypeBooking | null> {
  const { data, error } = await db
    .from('work_item_types')
    .select(
      'booking_status_id, booking_duration_minutes, booking_price_item_id, booking_intake_form_id, booking_cadence_minutes, booking_minimum_notice_minutes, booking_horizon_days, booking_allow_same_day, booking_reschedule_cutoff_minutes, booking_cancel_cutoff_minutes, booking_cancellation_status_id',
    )
    .eq('organization_id', input.organizationId)
    .eq('id', input.typeId)
    .maybeSingle();

  if (error) {
    throw fromDatabaseError(error, 'work_item_types.booking_read_failed');
  }

  // A status and a duration are the whole of what "published" means, and
  // `work_item_types_bookable_is_complete` keeps the pair together — so one null is enough to
  // answer, and there is no third state to represent.
  if (!data?.booking_status_id || data.booking_duration_minutes === null) return null;

  return {
    statusId: data.booking_status_id,
    durationMinutes: data.booking_duration_minutes,
    priceItemId: data.booking_price_item_id,
    intakeFormId: data.booking_intake_form_id,
    policy: {
      minimumNoticeMinutes: data.booking_minimum_notice_minutes,
      maximumHorizonDays: data.booking_horizon_days,
      cadenceMinutes: data.booking_cadence_minutes ?? data.booking_duration_minutes,
      allowSameDay: data.booking_allow_same_day,
      customerRescheduleCutoffMinutes: data.booking_reschedule_cutoff_minutes,
      customerCancellationCutoffMinutes: data.booking_cancel_cutoff_minutes,
      cancellationStatusId: data.booking_cancellation_status_id,
    },
  };
}

/**
 * Say how customers may book this kind of work: how often start times are offered, how much notice
 * and how far ahead, whether the same day is open, and until when a customer may reschedule or cancel
 * on their own (null = until it starts). Bounds are stated here for the message; the table's own
 * check is the guarantee. A cancellation status, when named, must be one that releases resources.
 */
export async function setTypeBookingPolicy(
  db: Db,
  input: { typeId: string; policy: BookingPolicy },
): Promise<void> {
  await requireActor(db);
  const { policy } = input;
  const whole = (value: number | null, low: number, high: number) =>
    value === null || (Number.isInteger(value) && value >= low && value <= high);

  if (!whole(policy.cadenceMinutes, 5, 1440)) {
    throw new DomainError('Start times are offered every five minutes to a day apart.', 'types.booking_cadence_invalid');
  }
  if (!whole(policy.minimumNoticeMinutes, 0, 129600)) {
    throw new DomainError('Notice is between none and ninety days.', 'types.booking_notice_invalid');
  }
  if (!whole(policy.maximumHorizonDays, 1, 730)) {
    throw new DomainError('Customers can book between one day and two years ahead.', 'types.booking_horizon_invalid');
  }
  if (!whole(policy.customerRescheduleCutoffMinutes, 0, 129600) || !whole(policy.customerCancellationCutoffMinutes, 0, 129600)) {
    throw new DomainError('A cutoff is between none and ninety days before the appointment.', 'types.booking_cutoff_invalid');
  }

  const { error } = await db.rpc('set_type_booking_policy', {
    p_type_id: input.typeId,
    p_cadence_minutes: policy.cadenceMinutes,
    p_minimum_notice_minutes: policy.minimumNoticeMinutes,
    p_horizon_days: policy.maximumHorizonDays,
    p_allow_same_day: policy.allowSameDay,
    p_reschedule_cutoff_minutes: policy.customerRescheduleCutoffMinutes as number,
    p_cancel_cutoff_minutes: policy.customerCancellationCutoffMinutes as number,
    p_cancellation_status_id: policy.cancellationStatusId as string,
  });

  if (error) {
    if (error.code === 'GD018') {
      throw new DomainError('A cancelled booking has to move to a stage that frees up its resources.', 'types.booking_cancellation_status_invalid');
    }
    if (error.code === '23503') {
      throw new DomainError('That stage belongs to a different kind of work.', 'types.booking_reference_invalid');
    }
    if (error.code === '42501') {
      throw new DomainError('Publish this kind of work to the booking page first, or you may not change it.', 'types.booking_policy_forbidden');
    }
    throw fromDatabaseError(error, 'types.booking_policy_failed');
  }
}

/**
 * Publish a type for public booking, or withdraw it.
 *
 * **There is no `bookable` flag**, and that is the design rather than an omission. A type is
 * bookable when the business has said which of that type's own statuses a booking arrives in
 * and how long one takes; passing `null` for the status withdraws it. A boolean beside those
 * columns would be a second answer able to contradict the first — bookable with no status, or
 * a status and not bookable — and a check constraint makes the pair the whole answer instead.
 *
 * The status must belong to *this type*, and the database says so: the reference is
 * `(organization_id, id, booking_status_id)` against `work_item_statuses (organization_id,
 * type_id, id)`, which is the status-belongs-to-its-type constraint's three-column shape. A booking cannot arrive in another type's
 * column even by writing the row directly.
 *
 * The price is optional. A business may take bookings without publishing what it charges, and
 * saying nothing is different from saying zero.
 */
export async function setTypeBookable(
  db: Db,
  input: {
    id: string;
    statusId: string | null;
    durationMinutes: number | null;
    priceItemId?: string | null;
  },
): Promise<void> {
  await requireActor(db);

  const publishing = input.statusId !== null;

  if (publishing && (!Number.isInteger(input.durationMinutes) || input.durationMinutes === null)) {
    throw new DomainError(
      'A bookable type needs to say how long the work takes.',
      'types.booking_duration_required',
    );
  }
  if (publishing && (input.durationMinutes! < 5 || input.durationMinutes! > 1440)) {
    throw new DomainError(
      'A booking lasts between five minutes and a day.',
      'types.booking_duration_invalid',
    );
  }

  const { error } = await db.rpc('set_type_bookable', {
    p_id: input.id,
    p_status_id: (input.statusId ?? null) as string,
    p_duration_minutes: (publishing ? input.durationMinutes : null) as number,
    p_price_item_id: (input.priceItemId || null) as string,
  });

  if (error) {
    // The three-column reference refusing a status that belongs to another type, or a
    // price book item that is not this tenant's.
    if (error.code === '23503') {
      throw new DomainError(
        'That stage belongs to a different kind of work, or that price is not this business’s.',
        'types.booking_reference_invalid',
      );
    }
    if (error.code === '23514') {
      // Two checks share this code; the constraint's name, which Postgres puts in the message, says which.
      if (error.message.includes('work_item_types_bookable_is_schedulable')) {
        throw new DomainError(
          'This work is not scheduled, so it cannot be booked. Turn scheduling on for it first.',
          'types.booking_requires_schedulable',
        );
      }
      throw new DomainError(
        'A bookable kind of work needs both a stage and a duration.',
        'types.booking_incomplete',
      );
    }
    if (error.code === '42501') {
      throw new DomainError('Your role cannot change kinds of work.', 'types.forbidden');
    }
    throw fromDatabaseError(error, 'types.booking_failed');
  }
}

/** The Work type, only when it belongs to this organization. */
export function findOrganizationWorkType(db: Db, organizationId: string, typeId: string) {
  return db.from('work_item_types').select('id').eq('organization_id', organizationId).eq('id', typeId).maybeSingle();
}
