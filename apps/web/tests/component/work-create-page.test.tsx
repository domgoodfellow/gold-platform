// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkCreatePage } from '@/features/work/work-create-page';
import { createWorkItemAction } from '@/features/work/actions';
import type { WorkCreateOptions } from '@/lib/application/work/create-options';
import { chooseOption, fieldValue, optionLabels } from '../support/select-field';
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const config = vi.hoisted(() => ({ createStatusAction: vi.fn(async () => ({ error: null as string | null })), addStarterStagesAction: vi.fn(async () => ({ error: null as string | null })), createTypeAction: vi.fn(async () => ({ error: null, createdTypeId: 'new-type' })) }));
vi.mock('@/features/work/configuration/actions', () => config);

vi.mock('@/features/work/actions', () => ({ createWorkItemAction: vi.fn(async () => ({ error: null })) }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});

const type = (id: string, name: string) => ({ id, name }) as WorkCreateOptions['types'][number];
const stage = (id: string, name: string) => ({ id, name }) as WorkCreateOptions['statusesByType'][string][number];
const options = (over: Partial<WorkCreateOptions> = {}): WorkCreateOptions => ({
  organizationId: 'org', types: [type('t1', 'Install'), type('t2', 'Repair'), type('t3', 'Survey')],
  statusesByType: { t1: [stage('s1', 'Booked')], t2: [stage('s2', 'Diagnosing'), stage('s3', 'Fixing')], t3: [] },
  customers: [], locations: [], resources: [], assets: [], definitions: [], assetsEnabled: false, ...over,
});
const open = async (ui: React.ReactElement) => { const user = userEvent.setup(); render(ui); return user; };

describe('New work page', () => {
  it('starts a job from an opportunity with its name and contact, sends which one, and offers no other contact', async () => {
    const user = await open(<WorkCreatePage options={options({ customers: [{ id: 'c1', label: 'Someone else' }] })} mayConfigure={false} initialTypeId="t1"
      origin={{ kind: 'opportunity', id: 'opp-1', title: 'Snow contract', contactName: 'Marie Roy' }} />);
    expect(screen.getByLabelText('Job title')).toHaveValue('Snow contract');
    expect(screen.queryByLabelText('Customer')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create work' }));
    const sent = Object.fromEntries((vi.mocked(createWorkItemAction).mock.calls[0] as unknown as [unknown, FormData])[1]);
    expect(sent).toMatchObject({ opportunityId: 'opp-1', title: 'Snow contract', statusId: 's1' });
    expect(sent).not.toHaveProperty('leadId');
    expect(sent).not.toHaveProperty('customerId');
  });

  it('offers every type, starts on the given one, and shows only that type’s stages', async () => {
    await open(<WorkCreatePage options={options()} mayConfigure={false} initialTypeId="t2" />);
    const dialog = screen.getByRole('region', { name: 'New work' });
    const typeSelect = within(dialog).getByLabelText('Work type');
    // A type that cannot start work yet says so in the list, so anyone can choose one that is ready.
    expect(await optionLabels(typeSelect)).toEqual(['Choose a Work type', 'Install', 'Repair', 'Survey (needs a starting stage)']);
    expect(fieldValue(typeSelect)).toBe('t2');
    const stages = () => optionLabels(within(dialog).getByLabelText('Starting stage'));
    expect(await stages()).toEqual(['Diagnosing', 'Fixing']);
    await chooseOption(typeSelect, 't1');
    expect(await stages()).toEqual(['Booked']);
  });

  it('explains a type with no stages, offers ready types and no configuration when not permitted', async () => {
    await open(<WorkCreatePage options={options()} mayConfigure={false} initialTypeId="t3" />);
    expect(screen.getByRole('heading', { name: 'Survey needs a starting stage' })).toBeInTheDocument();
    expect(screen.getByText(/has to finish setting up this kind of work/)).toBeInTheDocument();
    expect(screen.getByText(/choose a Work type that is ready/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: /Add a starting stage/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open Work type settings' })).toBeNull();
    expect(screen.queryByLabelText('Starting stage')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create work' })).toBeNull();
  });

  it('lets a configuring member add the starting stage in place, naming nothing for them, then returns to creation', async () => {
    const user = await open(<WorkCreatePage options={options()} mayConfigure initialTypeId="t3" />);
    const form = screen.getByRole('form', { name: 'Add a starting stage to Survey' });
    const name = within(form).getByLabelText('Or name the starting stage') as HTMLInputElement;
    // No stage is invented: the field starts empty and nothing is written until it is submitted.
    expect(name.value).toBe('');
    expect(config.createStatusAction).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Create work' })).toBeNull();
    await user.type(name, 'Booked in');
    await user.click(within(form).getByRole('button', { name: 'Add stage' }));
    expect(config.createStatusAction).toHaveBeenCalledTimes(1);
    const sent = (config.createStatusAction.mock.calls[0] as unknown as [unknown, FormData])[1];
    expect(Object.fromEntries(sent)).toEqual({ organizationId: 'org', typeId: 't3', name: 'Booked in' });
    expect(router.refresh).toHaveBeenCalled();
    // The chosen type survives the refresh that brings its new stage in.
    expect(fieldValue(screen.getByLabelText('Work type'))).toBe('t3');
    expect(screen.getByRole('link', { name: 'Open Work type settings' })).toHaveAttribute('href', '/organizations/org/work/configuration?type=t3&tab=workflow&returnTo=create');
  });

  it('offers the standard stages in one step, through the same Work type action', async () => {
    const user = await open(<WorkCreatePage options={options()} mayConfigure initialTypeId="t3" />);
    await user.click(screen.getByRole('button', { name: 'Add Booked, In progress and Done' }));
    expect(config.addStarterStagesAction).toHaveBeenCalledTimes(1);
    const sent = (config.addStarterStagesAction.mock.calls[0] as unknown as [unknown, FormData])[1];
    expect(Object.fromEntries(sent)).toEqual({ organizationId: 'org', typeId: 't3' });
    expect(router.refresh).toHaveBeenCalled();
    expect(config.createStatusAction).not.toHaveBeenCalled();
  });

  it('keeps the typed stage name when the stage is refused, and does not move on', async () => {
    config.createStatusAction.mockResolvedValueOnce({ error: 'A status with that name already exists.' });
    const user = await open(<WorkCreatePage options={options()} mayConfigure initialTypeId="t3" />);
    const name = screen.getByLabelText('Or name the starting stage') as HTMLInputElement;
    await user.type(name, 'Booked');
    await user.click(screen.getByRole('button', { name: 'Add stage' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    expect(name.value).toBe('Booked');
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('handles zero types with and without permission', async () => {
    const none = options({ types: [], statusesByType: {} });
    await open(<WorkCreatePage options={none} mayConfigure={false} />);
    expect(screen.getByText('No work types yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create type' })).toBeNull();
    cleanup();
    await open(<WorkCreatePage options={none} mayConfigure />);
    expect(screen.getByRole('button', { name: 'Create type' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Work type settings' })).toHaveAttribute('href', '/organizations/org/work/configuration?new=1&returnTo=create');
  });
});


it('does not choose an unrelated unusable type and always offers type creation to managers', async () => {
  await open(<WorkCreatePage options={options({ types: [type('oil', 'Oil Change')], statusesByType: { oil: [] } })} mayConfigure />);
  expect(fieldValue(screen.getByLabelText('Work type'))).toBe('');
  expect(screen.queryByLabelText('Starting stage')).toBeNull();
  expect(screen.queryByRole('form', { name: 'Add a starting stage to Oil Change' })).toBeNull();
  expect(screen.getByRole('link', { name: 'New Work type' })).toHaveAttribute('href', '/organizations/org/work/configuration?new=1&returnTo=create');
});

it('selects the linked service delivery type and submits the service, never its amount', async () => {
  const service = { id: 'service', name: 'Repair service', unit: 'visit', currency: 'CAD', unitAmountMinor: 25000, createdAt: '', deliveryTypeId: 't2' };
  await open(<WorkCreatePage options={options({ services: [service] })} initialServiceId="service" mayConfigure />);
  expect(fieldValue(screen.getByLabelText('Work type'))).toBe('t2');
  const form = screen.getByRole('form', { name: 'Create work' }) as HTMLFormElement;
  const data = new FormData(form);
  expect(data.get('serviceId')).toBe('service');
  expect(data.get('serviceQuantity')).toBe('1');
  expect([...data.keys()]).not.toContain('unitAmountMinor');
});

it('preserves a changed service in the address and discards the old draft after confirmation', async () => {
  const service = { id: 'first', name: 'First service', unit: 'visit', currency: 'CAD', unitAmountMinor: 25000, createdAt: '', deliveryTypeId: 't2' };
  const user = await open(<WorkCreatePage options={options({ services: [service, { ...service, id: 'second', name: 'Second service' }] })} initialServiceId="first" mayConfigure />);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  await user.type(screen.getByLabelText('Job title'), 'Old draft');
  await chooseOption(screen.getByLabelText(/^Catalog service/), 'second');
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByLabelText('Job title')).toHaveValue('');
  expect(new URL(window.location.href).searchParams.get('service')).toBe('second');
  expect(new FormData(screen.getByRole('form', { name: 'Create work' }) as HTMLFormElement).get('serviceId')).toBe('second');
  confirm.mockRestore();
});
