'use client';

import { useActionState, useId } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Button } from '@/components/controls/button';
import { CheckboxField } from '@/components/controls/checkbox-field';
import { ErrorText, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import {
  CONNECTOR_AUTH_METHODS,
  CONNECTOR_CAPABILITIES,
  CONNECTOR_CONNECTION_METHODS,
  CONNECTOR_STATUSES,
  type Connector,
  type ConnectorApp,
} from '@/lib/domain/integrations/connectors';
import {
  PROVIDER_SERVICE_IMPLEMENTATION_STATES,
  PROVIDER_SERVICE_VENDOR_STATUSES,
} from '@/lib/domain/providers/services';
import { IMPLEMENTATION_STATE_LABEL } from '@/features/catalogue/implementation-state';
import {
  removeConnectorAppAction,
  removeConnectorAppFeatureAction,
  saveConnectorAction,
  saveConnectorAppAction,
  setConnectorAppFeatureAction,
  uploadLogoAction,
  type ConnectorState,
} from '@/features/administration/integrations/connector-actions';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { Badge } from '@/components/display/data';
import { PageDrawer, PageDrawerContent, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import { SelectField } from '@/components/controls/select-field';

const INITIAL: ConnectorState = { error: null, saved: false };

/** A toast once a write lands; an error stays beside the control until the next try. */
function withToast(action: (previous: ConnectorState, data: FormData) => Promise<ConnectorState>, message: string) {
  return async (previous: ConnectorState, data: FormData) => {
    const result = await action(previous, data);
    if (result.saved) toast.success(message);
    return result;
  };
}

const STATUS_LABEL = { planned: 'Planned', beta: 'Beta', live: 'Live' } as const;
const CAPABILITY_LABEL: Record<string, string> = {
  app_connections: 'App connections',
  file_imports: 'File imports',
  data_mapping: 'Data mapping',
  scheduled_sync: 'Scheduled sync',
  triggers_actions: 'Triggers and actions',
  agent_tools: 'Agent tools',
};
const VENDOR_STATUS_LABEL: Record<string, string> = {
  generally_available: 'Generally available',
  preview: 'Preview',
  restricted: 'Restricted',
  legacy: 'Legacy',
};

/**
 * One form for both creating and editing a connector. Operational fields and public copy sit in
 * separate fieldsets on purpose: an admin can rewrite the marketing description without touching
 * anything that runs. Uses the canonical `Field`/`CheckboxField` primitives rather than a
 * second, file-local form abstraction (section 37).
 */
export function ConnectorForm({ connector }: { connector: Connector | null }) {
  const [state, action, pending] = useActionState(withToast(saveConnectorAction, 'Connector saved.'), INITIAL);
  const editing = connector !== null;

  return (
    <form action={action} className="mt-4 flex max-w-2xl flex-col gap-6">
      <input type="hidden" name="mode" value={editing ? 'edit' : 'create'} />
      <input type="hidden" name="iconRef" value={connector?.iconRef ?? ''} />

      <FieldSet>
        <FieldLegend>In the product</FieldLegend>
        <FieldGroup>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="key">Key</FieldLabel>
              <TextInput id="key" name="key" required maxLength={41} defaultValue={connector?.key} readOnly={editing} pattern="[a-z][a-z0-9_]*" />
              {editing ? <Hint>A key never changes: businesses and public addresses hold it.</Hint> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <TextInput id="name" name="name" required maxLength={120} defaultValue={connector?.name} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="description">Description shown to a business</FieldLabel>
            <TextInput id="description" name="description" maxLength={500} defaultValue={connector?.description} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="category">Category</FieldLabel>
              <TextInput id="category" name="category" required maxLength={60} defaultValue={connector?.category} />
            </Field>
            <Field>
              <FieldLabel htmlFor="suite">Suite</FieldLabel>
              <TextInput id="suite" name="suite" maxLength={60} defaultValue={connector?.suite ?? ''} placeholder="Optional" />
            </Field>
            <Field>
              <FieldLabel htmlFor="displayOrder">Display order</FieldLabel>
              <TextInput id="displayOrder" name="displayOrder" type="number" defaultValue={connector?.displayOrder ?? 0} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="status">Status</FieldLabel>
              <SelectField id="status" name="status" defaultValue={connector?.status ?? 'planned'} options={[...CONNECTOR_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]} />
            </Field>
            <Field>
              <FieldLabel htmlFor="authMethod">Authorizes with</FieldLabel>
              <SelectField id="authMethod" name="authMethod" defaultValue={connector?.authMethod ?? 'oauth2'} options={[...CONNECTOR_AUTH_METHODS.map((m) => ({ value: m, label: m }))]} />
            </Field>
            <Field>
              <FieldLabel htmlFor="connectionMethod">Connects by</FieldLabel>
              <SelectField id="connectionMethod" name="connectionMethod" defaultValue={connector?.connectionMethod ?? 'native'} options={[...CONNECTOR_CONNECTION_METHODS.map((m) => ({ value: m, label: m }))]} />
            </Field>
          </div>

          <CheckboxField
            id="isPublic"
            name="isPublic"
            label="Public — visible to every business, and eligible for the published catalogue"
            defaultChecked={connector?.isPublic ?? false}
          />

          <FieldSet className="gap-1">
            {/* Repeated raw Checkbox, not CheckboxField: several boxes share one name
                ("capabilities"), each needing its own `value` — the same reason multi_select's
                custom-field inputs use this shape rather than the single-boolean helper. */}
            <FieldLegend variant="label">What it lets GildOps do</FieldLegend>
            <div className="mt-1 grid gap-1 sm:grid-cols-2">
              {CONNECTOR_CAPABILITIES.map((capability) => {
                const id = `capability-${capability}`;
                return (
                  <div key={capability} className="flex items-center gap-2">
                    <Checkbox id={id} name="capabilities" value={capability} defaultChecked={connector?.capabilities.includes(capability)} />
                    <FieldLabel htmlFor={id} className="font-normal">
                      {CAPABILITY_LABEL[capability]}
                    </FieldLabel>
                  </div>
                );
              })}
            </div>
          </FieldSet>
        </FieldGroup>
      </FieldSet>

      <FieldSet>
        <FieldLegend>Public copy</FieldLegend>
        <FieldGroup>
          <Hint>Editing this changes the public integration catalogue and nothing that runs.</Hint>
          <Field>
            <FieldLabel htmlFor="marketingSlug">Public address</FieldLabel>
            <TextInput id="marketingSlug" name="marketingSlug" maxLength={61} defaultValue={connector?.marketingSlug ?? ''} placeholder="google-workspace" />
          </Field>
          <Field>
            <FieldLabel htmlFor="marketingSummary">Summary (200 characters)</FieldLabel>
            <TextInput id="marketingSummary" name="marketingSummary" maxLength={200} defaultValue={connector?.marketingSummary} />
          </Field>
          <Field>
            <FieldLabel htmlFor="marketingDescription">Description</FieldLabel>
            <TextArea id="marketingDescription" name="marketingDescription" rows={5} maxLength={4000} defaultValue={connector?.marketingDescription} />
          </Field>
        </FieldGroup>
      </FieldSet>

      <Button type="submit" disabled={pending} className="w-fit">
        {pending ? 'Saving…' : editing ? 'Save connector' : 'Create connector'}
      </Button>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

export function LogoForm({ connectorKey }: { connectorKey: string }) {
  const [state, action, pending] = useActionState(withToast(uploadLogoAction, 'Logo updated.'), INITIAL);
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-3">
      <input type="hidden" name="key" value={connectorKey} />
      <Field>
        <FieldLabel htmlFor="logo">Upload a logo</FieldLabel>
        <input id="logo" name="logo" type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" required className="text-sm" />
      </Field>
      <Button type="submit" tone="secondary" size="small" disabled={pending}>
        {pending ? 'Uploading…' : 'Upload'}
      </Button>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

/**
 * A child app/API — its own implementation and vendor truth, not inherited from the parent
 * connector (section 11, 38): Google Workspace being eventually "live" must not imply Forms sync
 * or Meet or Admin SDK all work.
 */
export function AppForm({ connectorKey, app }: { connectorKey: string; app?: ConnectorApp }) {
  const [state, action, pending] = useActionState(withToast(saveConnectorAppAction, app ? `${app.name} saved.` : 'App added.'), INITIAL);
  const ids = useId();
  const id = (name: string) => `${ids}-${name}`;
  return (
    <form action={action} className="mt-3 flex flex-col gap-3">
      <input type="hidden" name="connectorKey" value={connectorKey} />
      <div className="flex flex-wrap items-end gap-3">
        <Field>
          <FieldLabel htmlFor={id('key')}>Key</FieldLabel>
          <TextInput id={id('key')} name="key" required maxLength={41} pattern="[a-z][a-z0-9_]*" className="w-32" defaultValue={app?.key} readOnly={Boolean(app)} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id('name')}>Name</FieldLabel>
          <TextInput id={id('name')} name="name" required maxLength={120} className="w-40" defaultValue={app?.name} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id('description')}>Description</FieldLabel>
          <TextInput id={id('description')} name="description" maxLength={300} className="w-56" defaultValue={app?.description} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id('order')}>Order</FieldLabel>
          <TextInput id={id('order')} name="displayOrder" type="number" defaultValue={app?.displayOrder ?? 0} className="w-20" />
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field>
          <FieldLabel htmlFor={id('implementation')}>GildOps implementation</FieldLabel>
          <SelectField id={id('implementation')} name="implementationState" size="small" defaultValue={app?.implementationState ?? 'planned'} className="w-36" options={[...PROVIDER_SERVICE_IMPLEMENTATION_STATES.map((s) => ({ value: s, label: IMPLEMENTATION_STATE_LABEL[s] }))]} />
        </Field>
        <Field>
          <FieldLabel htmlFor={id('vendor-status')}>Vendor status</FieldLabel>
          <SelectField id={id('vendor-status')} name="vendorStatus" size="small" defaultValue={app?.vendorStatus ?? 'generally_available'} className="w-40" options={[...PROVIDER_SERVICE_VENDOR_STATUSES.map((s) => ({ value: s, label: VENDOR_STATUS_LABEL[s] }))]} />
        </Field>
        <Field className="flex-1">
          <FieldLabel htmlFor={id('docs')}>Docs URL</FieldLabel>
          <TextInput id={id('docs')} name="docsUrl" type="url" maxLength={500} placeholder="Optional" defaultValue={app?.docsUrl ?? ''} />
        </Field>
        <Button type="submit" tone="secondary" size="small" disabled={pending}>
          {pending ? 'Saving…' : app ? 'Save app' : 'Add app'}
        </Button>
      </div>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

export function RemoveAppButton({ connectorKey, appKey, appName }: { connectorKey: string; appKey: string; appName: string }) {
  const formId = useId();
  const [state, action, pending] = useActionState(withToast(removeConnectorAppAction, `${appName} removed.`), INITIAL);
  return (
    <form id={formId} action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="connectorKey" value={connectorKey} />
      <input type="hidden" name="key" value={appKey} />
      <ConfirmSubmit
        formId={formId}
        label="Remove"
        confirmLabel="Remove app"
        tone="secondary"
        pending={pending}
        description={`${appName} and the features it is recorded as supporting leave this connector. Connections businesses already hold are not changed.`}
      />
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

/**
 * Which features an app can support: a description the registry keeps, never an entitlement. Each
 * recorded feature can be removed; any registered feature not yet recorded can be added.
 */
export function AppFeatureControls({
  connectorAppId,
  supported,
  features,
}: {
  connectorAppId: string;
  supported: readonly { featureId: string; featureLabel: string }[];
  features: readonly { id: string; label: string; group: string }[];
}) {
  const addId = useId();
  const [added, add, adding] = useActionState(withToast(setConnectorAppFeatureAction, 'Feature recorded.'), INITIAL);
  const [removed, remove, removing] = useActionState(withToast(removeConnectorAppFeatureAction, 'Feature removed.'), INITIAL);
  const recorded = new Set(supported.map((feature) => feature.featureId));
  const available = features.filter((feature) => !recorded.has(feature.id));

  return (
    <div className="mt-2 flex flex-col gap-2">
      {supported.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Supported features">
          {supported.map((feature) => (
            <li key={feature.featureId}>
              <form action={remove} className="inline-flex items-center gap-1">
                <input type="hidden" name="connectorAppId" value={connectorAppId} />
                <input type="hidden" name="featureId" value={feature.featureId} />
                <Badge>{feature.featureLabel}</Badge>
                <Button type="submit" tone="text" size="tiny" disabled={removing} aria-label={`Remove ${feature.featureLabel}`}>
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorText role="alert">{removed.error}</ErrorText>
      {available.length > 0 ? (
        <form action={add} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="connectorAppId" value={connectorAppId} />
          <Field className="w-64">
            <FieldLabel htmlFor={addId}>Supports</FieldLabel>
            <SelectField
              id={addId}
              name="featureId"
              size="small"
              placeholder="Choose a feature"
              options={available.map((feature) => ({ value: feature.id, label: `${feature.group} · ${feature.label}` }))}
            />
          </Field>
          <Button type="submit" tone="secondary" size="small" disabled={adding}>
            {adding ? 'Adding…' : 'Add'}
          </Button>
        </form>
      ) : null}
      <ErrorText role="alert">{added.error}</ErrorText>
    </div>
  );
}

/** Edits one app in a drawer over the connector, with the same form that adds one. */
export function EditAppSheet({ connectorKey, app }: { connectorKey: string; app: ConnectorApp }) {
  return (
    <PageDrawer widthKey="administration.integrations.connector">
      <PageDrawerTrigger asChild>
        <Button type="button" tone="secondary" size="small">Edit</Button>
      </PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>Edit {app.name}</PageDrawerTitle>
        </PageDrawerHeader>
        <AppForm connectorKey={connectorKey} app={app} />
      </PageDrawerContent>
    </PageDrawer>
  );
}
