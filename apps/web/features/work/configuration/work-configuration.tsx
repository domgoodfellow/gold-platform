import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { cx } from '@/components/class-names';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { DividedList, EmptyState } from '@/components/surfaces/section';
import { NavigationList } from '@/components/navigation/navigation-list';
import { AddressTabs } from '@/components/navigation/address-tabs';
import { CompactEmptyState } from '@/components/operational/primitives';
import { TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EntityFieldsConfiguration } from '@/features/custom-fields/configuration/entity-fields-configuration';
import type { FieldDefinition } from '@/lib/domain/fields/field-definitions';
import type { PriceBookItem } from '@/lib/domain/pricing/price-book';
import type { WorkItemStatus } from '@/lib/domain/work-items/statuses';
import type { WorkItemTransition } from '@/lib/domain/work-items/transitions';
import type { TypeBooking, WorkItemType } from '@/lib/domain/work-items/types';
import type { TypeChecklistItem } from '@/lib/domain/work-items/checklists';
import type { ResourceCapability } from '@/lib/domain/resources/resource-capabilities';
import type { ResourceRequirement } from '@/lib/domain/work-items/requirements';
import { NewTypeDialog } from './new-type-dialog';
import { TypeLifecycle } from './type-lifecycle';
import { ResourceRequirementsEditor } from './resource-requirements';
import { TypePricing, type TypePricingData } from './type-pricing';
import { StartingStageForm } from '../starting-stage-form';
import { Card } from '@/components/surfaces/card';
import {
  AddTypeChecklistItemForm,
  CreateStatusForm,
  CreateTransitionForm,
  EditStatusForm,
  PublishTypeForm,
  RenameTypeForm,
  SchedulingTypeForm,
  TypeChecklistItemRow,
} from './work-config-forms';

export type WorkConfigurationData = {
  /** The tab a deep link asked for (`?tab=booking`). */
  initialTab?: string;
  organizationId: string;
  role: string;
  mayConfigure: boolean;
  types: WorkItemType[];
  selectedType: WorkItemType | null;
  statuses: WorkItemStatus[];
  transitions: WorkItemTransition[];
  templateSteps: TypeChecklistItem[];
  fieldDefinitions: FieldDefinition[];
  prices: PriceBookItem[];
  booking: TypeBooking | null;
  bookingEnabled: boolean;
  /** What the selected type needs. Only meaningful, and only shown, for a type that is scheduled. */
  requirements: ResourceRequirement[];
  /** The active capability vocabulary a requirement may name. */
  capabilities: ResourceCapability[];
  /** The forms a public booking of the selected type may ask: published, not archived. */
  intakeForms: Array<{ id: string; name: string }>;
  /** Where a type link should point — the Work page's Configure rail and the configuration route use different base paths. */
  typeHref: (typeId: string) => string;
  /**
   * `page` is the routed screen: a list beside the selected type on wide screens, one level at a
   * time on narrow ones. `rail` is the narrow Configure panel: a compact type strip above the type.
   */
  variant?: 'page' | 'rail';
  /** Page variant only: whether the URL named a type. On a narrow screen that opens the type; otherwise the list shows. */
  typeRequested?: boolean;
  /** Page variant only: the list of types, where a narrow screen's back link returns. */
  listHref?: string;
  /** Opens the New type drawer on load (`?new=1`). */
  createOpen?: boolean;
  deletable?: boolean;
  /** The selected type's priced items and stage costs; the Pricing tab appears when given. */
  pricing?: TypePricingData;
  /** Page variant only: the custom fields of all work are open instead of a type. */
  fieldsOpen?: boolean;
  /** Page variant only: where Fields opens. */
  fieldsHref?: string;
  /** Page variant only: online booking across every type is open instead of a type (`?tab=booking` with no type). */
  bookingOpen?: boolean;
  /** Page variant only: where Booking opens. Given only while online booking is on. */
  bookingHref?: string;
  /** What the Booking view reads: the public page, or where its address is set, and each offered type's length. */
  bookingOverview?: BookingOverview;
};

export type BookingOverview = {
  /** The public booking page (`/book/{slug}`), or null while the business has no public booking address. */
  publicPath: string | null;
  /** Where the public booking address is set, for a member who may set it. */
  addressHref?: string;
  /** Types offered online, by id, with the length a booking takes. */
  offered: Record<string, number>;
};

/**
 * Kinds of work, workflow, requirements, checklists and fields — the shape of Work, apart from
 * doing it. One component behind both the routed Work types page and the Work items Configure rail,
 * so both read and change the same thing; only the arrangement differs by `variant`.
 *
 * The page is a master–detail: the types, then the views across every type (Fields, Booking), beside
 * the selection; on a narrow screen one level at a time. A selected type is a query selection, not a
 * trail level, so the page's location ends at Work types and the type is named by its own heading.
 * The rail configures the type the Work items page is showing: that page's toolbar already chooses
 * the type, so the rail carries no second type switcher.
 *
 * Deliberately excludes operating hours: those describe Schedule, not Work, and stay on the
 * owner route directly rather than in this shared, rail-hosted component.
 */
export function WorkConfiguration(props: WorkConfigurationData) {
  const { organizationId, mayConfigure, types, selectedType, typeHref, createOpen, variant = 'page' } = props;
  const newType = mayConfigure ? (
    <NewTypeDialog organizationId={organizationId} typeHrefPrefix={typeHref('')} defaultOpen={createOpen} />
  ) : null;

  if (types.length === 0) {
    const empty = (
      <EmptyState title="No work types yet" action={newType}>
        {mayConfigure ? null : 'Someone who manages Work creates work types.'}
      </EmptyState>
    );
    return variant === 'rail' ? empty : <Card>{empty}</Card>;
  }

  if (variant === 'rail') return <TypeDetail {...props} headingAction={newType} />;

  const showDetail = Boolean(props.typeRequested || props.fieldsOpen || props.bookingOpen);
  const across = [
    ...(props.fieldsHref ? [{ key: 'fields', title: 'Fields', href: props.fieldsHref, chevron: true }] : []),
    ...(props.bookingHref ? [{ key: 'booking', title: 'Booking', href: props.bookingHref, chevron: true }] : []),
  ];
  return (
    <div className="@container min-w-0">
    <div className="grid min-w-0 gap-5 @3xl:grid-cols-[13rem_minmax(0,1fr)] @3xl:items-start">
      <Card className={cx('min-w-0', showDetail && 'hidden @3xl:flex')}>
        <div className="mb-1 flex min-h-9 items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Work types</h2>{newType}
        </div>
        <NavigationList label="Work types" density="compact" current={props.fieldsOpen || props.bookingOpen ? undefined : selectedType?.id} items={types.map(type => ({ key: type.id, title: type.name, href: typeHref(type.id), metadata: type.archivedAt ? 'Archived' : type.schedulable ? 'Scheduled' : 'Not scheduled', chevron: true }))} />
        {across.length ? (
          <NavigationList label="All work" density="compact" className="mt-3 border-t border-border pt-3" current={props.fieldsOpen ? 'fields' : props.bookingOpen ? 'booking' : undefined} items={across} />
        ) : null}
      </Card>

      <div className={cx('min-w-0', !showDetail && 'hidden @3xl:block')}>
        {props.listHref ? (
          <Link href={props.listHref} className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-foreground @3xl:hidden">
            <ChevronLeft aria-hidden className="size-4" />
            Work types
          </Link>
        ) : null}
        <Card>{props.fieldsOpen ? <WorkFields {...props} /> : props.bookingOpen ? <WorkBooking {...props} /> : <TypeDetail {...props} />}</Card>
      </div>
    </div>
    </div>
  );
}

/** One type's configuration. Everything here belongs to `selectedType` — nothing reaches another type. */
function TypeDetail({
  organizationId,
  mayConfigure,
  selectedType,
  statuses,
  transitions,
  templateSteps,
  prices,
  booking,
  bookingEnabled,
  requirements,
  capabilities,
  intakeForms,
  initialTab,
  deletable = false,
  pricing,
  variant = 'page',
  headingAction,
}: WorkConfigurationData & { headingAction?: ReactNode }) {
  if (!selectedType) return null;

  const tabs = ['general', 'workflow', ...(selectedType.schedulable ? ['requirements'] : []), 'checklists', ...(bookingEnabled ? ['booking'] : []), ...(pricing ? ['pricing'] : [])];
  // `?tab=` is a deep link, kept: the earlier name `types` still means General, and an unknown or unavailable value falls back to it.
  const requested = initialTab === 'types' ? 'general' : initialTab;
  const startTab = requested && tabs.includes(requested) ? requested : initialTab === undefined && statuses.length === 0 ? 'workflow' : 'general';
  const statusName = new Map(statuses.map((status) => [status.id, status.name]));
  const position = new Map(statuses.map((status, index) => [status.id, index]));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="wrap-break-word text-lg font-semibold">{selectedType.name}</h2>
        {mayConfigure ? null : <Badge>View only</Badge>}
        {headingAction ? <div className="ml-auto">{headingAction}</div> : null}
      </div>

      {/* The routed page keeps the chosen tab in its address; the rail sits on the Work items address and keeps it locally. */}
      <AddressTabs key={`${selectedType.id}:${initialTab ?? 'default'}`} param={variant === 'page' ? 'tab' : undefined} defaultValue={startTab} className="min-w-0 gap-5">
        <TabsList aria-label="Work settings">
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="workflow">Workflow</TabsTrigger>
          {selectedType.schedulable ? <TabsTrigger value="requirements">Requirements</TabsTrigger> : null}
          <TabsTrigger value="checklists">Checklists</TabsTrigger>
          {bookingEnabled ? <TabsTrigger value="booking">Booking</TabsTrigger> : null}
          {pricing ? <TabsTrigger value="pricing">Pricing</TabsTrigger> : null}
        </TabsList>

        <TabsContent value="general" className="flex max-w-2xl flex-col gap-5">
          {mayConfigure ? (
            <>
              <RenameTypeForm organizationId={organizationId} typeId={selectedType.id} name={selectedType.name} />
              <SchedulingTypeForm
                organizationId={organizationId}
                typeId={selectedType.id}
                typeName={selectedType.name}
                schedulable={selectedType.schedulable}
                published={booking !== null}
                disabled={false}
              />
              <TypeLifecycle organizationId={organizationId} typeId={selectedType.id} archived={Boolean(selectedType.archivedAt)} deletable={deletable} />
            </>
          ) : (
            <p className="text-sm">{selectedType.schedulable ? 'Scheduled work.' : 'Not scheduled.'}</p>
          )}
        </TabsContent>

        <TabsContent value="workflow" className="flex max-w-3xl flex-col gap-8">
          {/* Stages in their order, then the moves between them: the workflow work of this type follows. */}
          <section className="flex flex-col gap-3" aria-labelledby="workflow-stages">
            <h3 id="workflow-stages" className="text-sm font-semibold">Stages</h3>
            {statuses.length === 0 ? (mayConfigure ? <StartingStageForm organizationId={organizationId} typeId={selectedType.id} typeName={selectedType.name} /> : <p className="text-sm text-muted">No stages yet.</p>) : null}
            {statuses.length > 0 ? (
              <ol aria-label="Stages in order" className="flex flex-col divide-y divide-border rounded-[var(--visual-radius,0.625rem)] border border-border">
                {statuses.map((status, index) => (
                  <li key={status.id} className="flex flex-col gap-1 px-3 py-1 sm:flex-row sm:items-center sm:gap-3">
                    <span className="flex shrink-0 items-center gap-2 pt-2 text-xs text-muted sm:w-24 sm:pt-0">
                      <span aria-hidden className="flex size-5 items-center justify-center rounded-full bg-secondary tabular-nums">{index + 1}</span>
                      {index === 0 ? 'Starts here' : null}
                    </span>
                    {mayConfigure ? <div className="min-w-0 flex-1"><EditStatusForm organizationId={organizationId} status={status} /></div> : <span className="py-2 text-sm">{status.name}</span>}
                  </li>
                ))}
              </ol>
            ) : null}
            {mayConfigure && statuses.length > 0 ? <CreateStatusForm organizationId={organizationId} typeId={selectedType.id} /> : null}
          </section>

          {statuses.length >= 2 ? (
            <section className="flex flex-col gap-3" aria-labelledby="workflow-moves">
              <h3 id="workflow-moves" className="text-sm font-semibold">Allowed moves</h3>
              {/* An unconfigured type is frozen, not unconstrained. */}
              {transitions.length === 0 ? <p className="text-sm text-muted">None yet, so work of this type cannot change stage.</p> : (
                <ul aria-label="Allowed moves" className="flex flex-col gap-1 text-sm">
                  {[...transitions].sort((a, b) => (position.get(a.fromStatusId) ?? 0) - (position.get(b.fromStatusId) ?? 0) || (position.get(a.toStatusId) ?? 0) - (position.get(b.toStatusId) ?? 0)).map((t) => <li key={t.id}>{statusName.get(t.fromStatusId) ?? '?'} <span aria-hidden className="text-subtle">→</span><span className="sr-only"> to </span> {statusName.get(t.toStatusId) ?? '?'}</li>)}
                </ul>
              )}
              {mayConfigure ? <CreateTransitionForm organizationId={organizationId} typeId={selectedType.id} statuses={statuses} /> : null}
            </section>
          ) : null}
        </TabsContent>

        {selectedType.schedulable ? (
          <TabsContent value="requirements" className="max-w-2xl">
            <ResourceRequirementsEditor
              organizationId={organizationId}
              typeId={selectedType.id}
              typeName={selectedType.name}
              requirements={requirements}
              capabilities={capabilities}
              mayConfigure={mayConfigure}
            />
          </TabsContent>
        ) : null}

        <TabsContent value="checklists" className="flex max-w-2xl flex-col gap-3">
          {/* Copied onto each job at creation, never joined — editing this list never reaches a job that already exists. */}
          <p className="text-sm text-muted">
            {templateSteps.length === 0 ? 'No steps yet.' : 'Steps are copied onto new work. Existing work is unchanged.'}
          </p>
          {templateSteps.length > 0 ? (
            <DividedList as="div">
              {templateSteps.map((item) =>
                mayConfigure ? (
                  <TypeChecklistItemRow key={item.id} organizationId={organizationId} item={item} />
                ) : (
                  <p key={item.id} className="py-1 text-sm">{item.label}</p>
                ),
              )}
            </DividedList>
          ) : null}
          {mayConfigure ? <AddTypeChecklistItemForm organizationId={organizationId} typeId={selectedType.id} /> : null}
        </TabsContent>

        {bookingEnabled ? (
          <TabsContent value="booking" className="max-w-2xl">
            <p className="text-sm text-muted">Booking decides whether customers can request this work online and on what terms. When it can happen still comes from Schedule hours and each resource&rsquo;s availability.</p>
            <PublishTypeForm
              organizationId={organizationId}
              typeId={selectedType.id}
              typeName={selectedType.name}
              statuses={statuses}
              prices={prices}
              booking={booking}
              intakeForms={intakeForms}
              schedulable={selectedType.schedulable}
              disabled={!mayConfigure}
            />
          </TabsContent>
        ) : null}

        {pricing ? (
          <TabsContent value="pricing" className="max-w-3xl">
            <TypePricing organizationId={organizationId} typeId={selectedType.id} typeName={selectedType.name} data={pricing} />
          </TabsContent>
        ) : null}
      </AddressTabs>
    </div>
  );
}

/**
 * Online booking across every type: the public page, or the missing address, then each active type
 * and whether customers can book it, each opening that type's Booking tab. Studio's Booking entry
 * point lands here, so the person sees every type rather than an arbitrary first one.
 */
function WorkBooking({ types, bookingEnabled, bookingOverview, typeHref }: WorkConfigurationData) {
  const active = types.filter((type) => !type.archivedAt);
  const offered = bookingOverview?.offered ?? {};
  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-4">
      <h2 className="text-lg font-semibold">Booking</h2>
      {!bookingEnabled ? <CompactEmptyState kind="not-configured">Online booking is off.</CompactEmptyState> : <>
        <DefinitionList>
          <Detail label="Public page">{bookingOverview?.publicPath
            ? <a href={bookingOverview.publicPath} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">{bookingOverview.publicPath}</a>
            : <span>No public booking address{bookingOverview?.addressHref ? <> · <Link href={bookingOverview.addressHref} className="text-accent-text hover:underline">Set the address</Link></> : null}</span>}</Detail>
        </DefinitionList>
        <NavigationList label="Booking by work type" density="compact" items={active.map((type) => ({
          key: type.id,
          title: type.name,
          href: `${typeHref(type.id)}&tab=booking`,
          metadata: offered[type.id] !== undefined ? `Offered online · ${offered[type.id]} min` : type.schedulable ? 'Not offered' : 'Not scheduled',
          chevron: true,
        }))} />
      </>}
    </div>
  );
}

/** The custom fields every piece of work carries, whatever its type. */
function WorkFields({ organizationId, role, mayConfigure, fieldDefinitions }: WorkConfigurationData) {
  return (
    <div className="flex min-w-0 max-w-2xl flex-col gap-4">
      <h2 className="text-lg font-semibold">Fields</h2>
      <EntityFieldsConfiguration
        organizationId={organizationId}
        entityType="work_item"
        role={role}
        mayConfigure={mayConfigure}
        definitions={fieldDefinitions}
      />
    </div>
  );
}
