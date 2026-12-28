import type { SystemWorkflowDefinition } from './types';

/** GildOps' own machinery. Platform staff only: `index.ts` never returns one for a business. */
export const SYSTEM_WORKFLOWS: readonly SystemWorkflowDefinition[] = [
  {
    key: 'platform.clock', revision: 2, ownership: 'system', domain: 'automation', name: 'Automation clock',
    purpose: 'Fetches weather for watched locations, runs due workflows and retries, sends queued workflow messages, makes queued tool calls and runs due account checks.',
    trigger: { kind: 'clock', label: 'Every 15 minutes' },
    requires: { platform: 'platform.health' }, settings: ['failures'], records: ['failures'],
    steps: [
      { key: 'weather', kind: 'action', label: 'Fetch weather for watched jobs' },
      { key: 'due', kind: 'action', label: 'Run what is due, then retries', fixed: 'Businesses that may not run workflows are left out.' },
      { key: 'messages', kind: 'action', label: 'Send queued messages' },
      { key: 'tools', kind: 'action', label: 'Make queued tool calls' },
      { key: 'checks', kind: 'action', label: 'Run delegated account checks' },
      { key: 'health', kind: 'outcome', label: 'Record that the clock ran', next: [] },
    ],
    dependsOn: ['platform.provider_check'],
  },
  {
    key: 'platform.notification_worker', revision: 1, ownership: 'system', domain: 'delivery', name: 'Customer notification worker',
    purpose: 'Sends queued service update emails and address confirmations for every business.',
    trigger: { kind: 'clock', label: 'Every minute' },
    requires: { platform: 'platform.health' }, records: ['failures'],
    steps: [
      { key: 'claim', kind: 'action', label: 'Take one job at a time' },
      { key: 'send', kind: 'action', label: 'Send from the business’s sender' },
      { key: 'finish', kind: 'outcome', label: 'Record the answer', fixed: 'An unanswered send is held, never repeated.', next: [] },
    ],
  },
  {
    key: 'platform.import_worker', revision: 1, ownership: 'system', domain: 'integrations', name: 'Import worker',
    purpose: 'Applies the contact and price book imports people have queued.',
    trigger: { kind: 'clock', label: 'Every minute' },
    requires: { platform: 'platform.health' }, records: ['failures'],
    steps: [
      { key: 'claim', kind: 'action', label: 'Take the import that has waited longest' },
      { key: 'apply', kind: 'action', label: 'Apply 100 rows', detail: 'As the person who queued it, so losing permission stops it.' },
      { key: 'finish', kind: 'outcome', label: 'Continue, or leave the queue', next: [] },
    ],
  },
  {
    key: 'platform.sync_worker', revision: 1, ownership: 'system', domain: 'integrations', name: 'Source synchronization worker',
    purpose: 'Refreshes connected sources that are due and sends calendar changes to Google.',
    trigger: { kind: 'clock', label: 'Every 15 minutes' },
    requires: { platform: 'platform.health' }, records: ['failures'],
    steps: [
      { key: 'due', kind: 'action', label: 'List sources that are due' },
      { key: 'read', kind: 'action', label: 'Refresh each one', detail: 'One failure does not stop the rest.' },
      { key: 'push', kind: 'outcome', label: 'Send calendar changes', next: [] },
    ],
  },
  {
    key: 'platform.provider_check', revision: 1, ownership: 'system', domain: 'providers', name: 'Scheduled service check',
    purpose: 'Checks the outside accounts an operator chose, on the schedule they set.',
    trigger: { kind: 'clock', label: 'With the automation clock, when due' },
    requires: { platform: 'platform.providers' }, settings: ['providers'], records: ['failures', 'providers'],
    steps: [
      { key: 'authority', kind: 'decision', label: 'Is the delegation still valid?', next: [{ to: 'check', label: 'Yes' }, { to: 'refused', label: 'No' }] },
      { key: 'check', kind: 'action', label: 'Verify the account', next: [{ to: 'recorded', label: 'Then' }] },
      { key: 'recorded', kind: 'outcome', label: 'Result recorded', next: [] },
      { key: 'refused', kind: 'outcome', label: 'Refusal recorded', next: [] },
    ],
  },
  {
    key: 'platform.provision', revision: 1, ownership: 'system', domain: 'platform', name: 'Business provisioning',
    purpose: 'Creates a business with its owner, terms and optional setup draft.',
    trigger: { kind: 'person', label: 'Staff create a business' },
    requires: { platform: 'platform.organizations' }, settings: ['organizations', 'templates'], records: ['organizations'],
    steps: [
      { key: 'create', kind: 'action', label: 'Create business, owner role and terms', fixed: 'All of it happens or none.' },
      { key: 'draft', kind: 'decision', label: 'Was a starting template chosen?', next: [{ to: 'setup', label: 'Yes' }, { to: 'open', label: 'No' }] },
      { key: 'setup', kind: 'outcome', label: 'Setup draft waits for the owner', next: [] },
      { key: 'open', kind: 'outcome', label: 'Owner starts from empty', next: [] },
    ],
  },
  {
    key: 'platform.proposal_handoff', revision: 1, ownership: 'system', domain: 'platform', name: 'Accepted proposal to business',
    purpose: 'Creates the business a customer of GildOps bought, on the plan they accepted.',
    trigger: { kind: 'person', label: 'Staff hand off an accepted proposal' },
    requires: { platform: 'platform.organizations' }, records: ['organizations'],
    steps: [
      { key: 'lock', kind: 'decision', label: 'Already handed off?', next: [{ to: 'create', label: 'No' }, { to: 'same', label: 'Yes' }] },
      { key: 'create', kind: 'outcome', label: 'Create the business and its plan', next: [] },
      { key: 'same', kind: 'outcome', label: 'Return the first result', next: [] },
    ],
    dependsOn: ['platform.provision', 'platform.entitlement'],
  },
  {
    key: 'platform.entitlement', revision: 1, ownership: 'system', domain: 'platform-billing', name: 'Subscription to plan',
    purpose: 'Gives a business the plan its GildOps subscription line sells, and ends it with the line.',
    trigger: { kind: 'event', label: 'A subscription line changes' },
    requires: { platform: 'platform.organizations' }, records: ['organizations'],
    steps: [
      { key: 'line', kind: 'decision', label: 'Is the line in force?', next: [{ to: 'assign', label: 'Yes' }, { to: 'end', label: 'No' }] },
      { key: 'assign', kind: 'outcome', label: 'Assign the plan', next: [] },
      { key: 'end', kind: 'outcome', label: 'End the plan', next: [] },
    ],
  },
  {
    key: 'platform.billing_sync', revision: 1, ownership: 'system', domain: 'platform-billing', name: 'GildOps billing callbacks',
    purpose: 'Keeps GildOps’ copy of each business’s subscription in step with the billing service.',
    trigger: { kind: 'callback', label: 'The billing service calls back' },
    requires: { platform: 'platform.health' }, settings: ['billing-deliveries'], records: ['billing-deliveries'],
    steps: [
      { key: 'signature', kind: 'decision', label: 'Is it signed?', next: [{ to: 'order', label: 'Yes' }, { to: 'rejected', label: 'No' }] },
      { key: 'order', kind: 'decision', label: 'New, and newer than what is held?', next: [{ to: 'apply', label: 'Yes' }, { to: 'ignored', label: 'No' }] },
      { key: 'apply', kind: 'outcome', label: 'Update the subscription', fixed: 'A sandbox subscription never opens a live business.', next: [] },
      { key: 'ignored', kind: 'outcome', label: 'Recorded and not applied', next: [] },
      { key: 'rejected', kind: 'outcome', label: 'Rejected', next: [] },
    ],
  },
  {
    key: 'platform.payment_callbacks', revision: 1, ownership: 'system', domain: 'finance', name: 'Customer payment callbacks',
    purpose: 'Records what businesses’ customers paid by card.',
    trigger: { kind: 'callback', label: 'The payment service calls back' },
    requires: { platform: 'platform.health' }, records: ['failures'],
    steps: [
      { key: 'signature', kind: 'decision', label: 'Is it signed?', next: [{ to: 'record', label: 'Yes' }, { to: 'rejected', label: 'No' }] },
      { key: 'record', kind: 'outcome', label: 'Record the payment once', fixed: 'Never held back by a suspension.', next: [] },
      { key: 'rejected', kind: 'outcome', label: 'Rejected', next: [] },
    ],
  },
  {
    key: 'platform.email_callbacks', revision: 1, ownership: 'system', domain: 'email', name: 'Email callbacks',
    purpose: 'Files incoming email and records delivery, bounces and complaints.',
    trigger: { kind: 'callback', label: 'The email service calls back' },
    requires: { platform: 'platform.health' }, records: ['failures'],
    steps: [
      { key: 'signature', kind: 'decision', label: 'Is it signed?', next: [{ to: 'apply', label: 'Yes' }, { to: 'rejected', label: 'No' }] },
      { key: 'apply', kind: 'outcome', label: 'Update the message it names', next: [] },
      { key: 'rejected', kind: 'outcome', label: 'Rejected', next: [] },
    ],
  },
  {
    key: 'platform.voice_callbacks', revision: 1, ownership: 'system', domain: 'voice', name: 'Calling and text callbacks',
    purpose: 'Answers the phone service’s questions about each call and records what happened.',
    trigger: { kind: 'callback', label: 'The phone service calls back' },
    requires: { platform: 'platform.health' }, settings: ['providers'], records: ['failures'],
    steps: [
      { key: 'signature', kind: 'decision', label: 'Is it signed?', next: [{ to: 'business', label: 'Yes' }, { to: 'rejected', label: 'No' }] },
      { key: 'business', kind: 'action', label: 'Find the business by its number', next: [{ to: 'apply', label: 'Then' }] },
      { key: 'apply', kind: 'outcome', label: 'Route it or record it', fixed: 'A repeated or late callback changes nothing.', next: [] },
      { key: 'rejected', kind: 'outcome', label: 'Rejected', next: [] },
    ],
  },
  {
    key: 'platform.telephony', revision: 1, ownership: 'system', domain: 'providers', name: 'Calling account provisioning',
    purpose: 'Opens a calling account for a business, buys its number and points the number at GildOps.',
    trigger: { kind: 'person', label: 'Staff provision calling' },
    requires: { platform: 'platform.providers' }, settings: ['providers'], records: ['providers'],
    steps: [
      { key: 'account', kind: 'action', label: 'Open the account' },
      { key: 'number', kind: 'action', label: 'Buy and set up the number' },
      { key: 'compare', kind: 'outcome', label: 'Compare with the carrier’s record', next: [] },
    ],
  },
  {
    key: 'platform.inquiry', revision: 1, ownership: 'system', domain: 'marketing', name: 'GildOps website enquiry',
    purpose: 'Files an enquiry from GildOps’ own website in GildOps’ CRM.',
    trigger: { kind: 'person', label: 'A visitor submits the website form' },
    requires: { platform: 'platform.organizations' }, records: ['organizations'],
    steps: [
      { key: 'limit', kind: 'decision', label: 'Within the limit?', next: [{ to: 'file', label: 'Yes' }, { to: 'refused', label: 'No' }] },
      { key: 'file', kind: 'outcome', label: 'Contact created with the answers', next: [] },
      { key: 'refused', kind: 'outcome', label: 'Refused', next: [] },
    ],
  },
];
