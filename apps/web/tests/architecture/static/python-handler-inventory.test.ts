import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The deployable handlers, held to one another so their count cannot drift again.
 *
 * Four things describe the same set and had come to disagree: the files under `apps/api/api/`, the
 * rewrites in `apps/api/vercel.json`, the route authority named in `apps/api/README.md`, and the handler wiring
 * test. Two handlers had no rewrite (so their documented route did not exist), the README listed seven
 * of thirteen, and one handler had no wiring test. The table below is the single explicit inventory;
 * each of the four is checked against it, so adding, removing or forgetting a handler fails here.
 *
 * Every handler here takes input from outside a trust boundary, so every one must be driven by
 * `tests/component/test_handlers.py`. `trust` says how the handler decides to believe its caller, and
 * the marker is what has to still appear in its source: a handler that stops calling its check
 * stops matching its row.
 *
 * **The top-level folder names the caller, and so the check.** A handler sits in `webhooks/` because a
 * provider calls it and it verifies that provider's signature; in `tasks/` because the scheduler calls
 * it; in `commands/` because a signed-in person does; in `public/` because a website visitor does; in
 * `internal/` because another GildOps service does. `GROUPS` holds each folder to the checks that
 * caller allows, so a handler filed in the wrong folder fails here.
 */

const API = fileURLToPath(new URL('../../../../api', import.meta.url));
const read = (path: string) => readFileSync(join(API, path), 'utf8');

const TRUST = {
  'stripe-signature': /stripe-signature/i,
  // The one shared check every carrier callback runs: it finds the signing secret of the calling
  // account the request names and verifies the carrier's signature with it.
  // The email webhooks under this label verify their own provider's signature directly.
  'provider-signature': /callback_refusal\(|verify_signature\(/,
  'cron-secret': /cron_secret/i,
  'bearer-token': /require_caller\(/,
  'shared-key': /x-gold-public-chat-key/,
  'voice-agent-signature': /receive_voice_event\(/,
  'runtime-signature': /verifyRequest\(/,
  // The person's own session token, which the writer has the database check before anything else.
  'person-session': /runCommand\(token,/,
} as const;

type Trust = keyof typeof TRUST;

const GROUPS: Record<string, readonly Trust[]> = {
  webhooks: ['stripe-signature', 'provider-signature', 'voice-agent-signature'],
  tasks: ['cron-secret'],
  commands: ['bearer-token', 'person-session'],
  public: ['shared-key'],
  internal: ['runtime-signature'],
};

const INVENTORY: { file: string; route: string; trust: Trust; runtime?: 'node' }[] = [
  { file: 'webhooks/stripe/payments', route: '/webhooks/stripe', trust: 'stripe-signature' },
  { file: 'webhooks/stripe/platform_billing', route: '/webhooks/stripe-platform-billing', trust: 'stripe-signature' },
  { file: 'webhooks/twilio/voice/inbound', route: '/voice/inbound', trust: 'provider-signature' },
  { file: 'webhooks/twilio/voice/outbound', route: '/voice/outbound', trust: 'provider-signature' },
  { file: 'webhooks/twilio/voice/status', route: '/voice/status', trust: 'provider-signature' },
  { file: 'webhooks/twilio/voice/recording', route: '/voice/recording', trust: 'provider-signature' },
  { file: 'webhooks/twilio/messaging/inbound', route: '/sms/inbound', trust: 'provider-signature' },
  { file: 'webhooks/twilio/messaging/status', route: '/sms/status', trust: 'provider-signature' },
  { file: 'webhooks/resend/invitation_email', route: '/webhooks/invitation-email', trust: 'provider-signature' },
  { file: 'webhooks/resend/tenant_email', route: '/webhooks/tenant-email', trust: 'provider-signature' },
  { file: 'webhooks/voice_agent/events', route: '/voice/agent/events', trust: 'voice-agent-signature' },
  { file: 'tasks/automation', route: '/tasks/automation-tick', trust: 'cron-secret' },
  { file: 'tasks/customer_notifications', route: '/tasks/customer-notifications', trust: 'cron-secret' },
  { file: 'tasks/imports', route: '/tasks/imports', trust: 'cron-secret' },
  { file: 'tasks/integration_sync', route: '/tasks/integration-sync', trust: 'cron-secret' },
  { file: 'commands/ai/ask', route: '/ai/ask', trust: 'bearer-token' },
  { file: 'commands/ai/draft_configuration', route: '/ai/draft-configuration', trust: 'bearer-token' },
  { file: 'commands/ai/voice', route: '/ai/voice', trust: 'bearer-token' },
  { file: 'commands/crm/change_customer_stage', route: '/crm/change-customer-stage', trust: 'bearer-token' },
  { file: 'commands/communications/voice_operations', route: '/voice/operate', trust: 'bearer-token' },
  { file: 'commands/communications/voice_wrap_up_call', route: '/voice/wrap-up-call', trust: 'bearer-token' },
  { file: 'commands/communications/email_send', route: '/communications/email/send', trust: 'bearer-token' },
  { file: 'commands/communications/email_test_send', route: '/email/test-send', trust: 'bearer-token' },
  { file: 'commands/communications/routing_preview_inbound', route: '/routing/preview-inbound', trust: 'bearer-token' },
  { file: 'commands/communications/routing_preview_outbound', route: '/routing/preview-outbound', trust: 'bearer-token' },
  { file: 'commands/organizations/domains', route: '/organizations/domains', trust: 'bearer-token' },
  { file: 'commands/organizations/email_domains', route: '/organizations/email-domains', trust: 'bearer-token' },
  { file: 'commands/organizations/invitation_email', route: '/invitations/email', trust: 'bearer-token' },
  { file: 'commands/organizations/billing_customer', route: '/platform-billing/customer', trust: 'bearer-token' },
  { file: 'commands/integrations/operations', route: '/integrations/operate', trust: 'bearer-token' },
  { file: 'commands/integrations/library', route: '/integrations/library', trust: 'bearer-token' },
  { file: 'commands/administration/provider_operations', route: '/providers/operate', trust: 'bearer-token' },
  { file: 'commands/administration/email_readiness', route: '/platform/email-readiness', trust: 'bearer-token' },
  { file: 'commands/administration/exchange_rates', route: '/exchange-rates', trust: 'bearer-token' },
  { file: 'commands/finance/invoice_documents', route: '/invoice-documents', trust: 'person-session', runtime: 'node' },
  { file: 'public/chat', route: '/public_chat', trust: 'shared-key' },
  { file: 'internal/library_runtime', route: '/integrations/library-runtime', trust: 'runtime-signature', runtime: 'node' },
];

/** Every file and folder under `apps/api/api`, as forward-slash paths relative to it. */
function walk(relative = ''): { files: string[]; folders: string[] } {
  const files: string[] = [];
  const folders: string[] = [];
  for (const entry of readdirSync(join(API, 'api', relative), { withFileTypes: true })) {
    if (entry.name === '__pycache__') continue;
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      folders.push(path);
      const inner = walk(path);
      files.push(...inner.files);
      folders.push(...inner.folders);
    } else {
      files.push(path);
    }
  }
  return { files, folders };
}

const tree = walk();
const python = tree.files.filter((path) => path.endsWith('.py'));
const handlers = python
  .filter((path) => /^class handler\b/m.test(read(`api/${path}`)))
  .map((path) => path.replace(/\.py$/, ''));
const byFile = new Map(INVENTORY.map((entry) => [entry.file, entry]));
const source = (entry: (typeof INVENTORY)[number]) => read(`api/${entry.file}.${entry.runtime === 'node' ? 'mjs' : 'py'}`);

describe('the deployable handlers in apps/api/api', () => {
  it('are exactly the inventory, so a new one must be declared and an old one removed from it', () => {
    expect([...handlers].sort()).toEqual(INVENTORY.filter((entry) => entry.runtime !== 'node').map((entry) => entry.file).sort());
    expect(tree.files.filter((path) => path.endsWith('.mjs')).sort()).toEqual(
      INVENTORY.filter((entry) => entry.runtime === 'node').map((entry) => `${entry.file}.mjs`).sort(),
    );
  });

  it('leave nothing else in the tree but package files', () => {
    expect(python.filter((path) => !path.endsWith('__init__.py') && !handlers.includes(path.replace(/\.py$/, '')))).toEqual([]);
    expect(tree.files.filter((path) => !path.endsWith('.py') && !path.endsWith('.mjs'))).toEqual([]);
  });

  it('sit in a caller folder, never at the top level, and every folder is a package', () => {
    expect(tree.files.filter((path) => !path.includes('/') && path !== '__init__.py')).toEqual([]);
    expect(tree.folders.filter((path) => !path.includes('/') && !(path in GROUPS))).toEqual([]);
    expect(tree.folders.filter((path) => !tree.files.includes(`${path}/__init__.py`))).toEqual([]);
  });

  it('each still calls the check its row says it trusts its caller by', () => {
    for (const entry of INVENTORY) {
      expect(TRUST[entry.trust].test(source(entry)), `${entry.file} no longer shows its ${entry.trust} check`).toBe(true);
    }
  });

  it('each sits in the folder for the caller its check expects', () => {
    for (const entry of INVENTORY) {
      const group = entry.file.split('/')[0];
      expect(GROUPS[group] ?? [], `${entry.file} trusts its caller by ${entry.trust}, which ${group}/ does not hold`).toContain(entry.trust);
    }
  });
});

describe('vercel.json', () => {
  const config = JSON.parse(read('vercel.json')) as {
    rewrites: { source: string; destination: string }[];
    crons?: { path: string }[];
  };

  it('routes every handler at its documented route, and routes nothing else', () => {
    const declared = config.rewrites.map((rewrite) => `${rewrite.source} -> ${rewrite.destination}`).sort();

    expect(declared).toEqual(INVENTORY.map((entry) => `${entry.route} -> /api/${entry.file}`).sort());
  });

  it('schedules only a route that exists', () => {
    const routes = new Set(INVENTORY.map((entry) => entry.route));

    for (const cron of config.crons ?? []) expect(routes.has(cron.path), cron.path).toBe(true);
  });
});

describe('the README names the one route authority and keeps no second table', () => {
  const readme = read('README.md');

  it('points at vercel.json as the executable route mapping', () => {
    expect(readme).toContain('apps/api/vercel.json');
  });

  it('does not restate the routes as a table that could drift from it', () => {
    expect(readme).not.toMatch(/^\|\s*`(?:GET|POST)[^`]* \/[^`]+`\s*\|\s*`api\//m);
  });
});

describe('the handler wiring test', () => {
  const wiring = read('tests/component/test_handlers.py');
  const imported = [...wiring.matchAll(/^import api\.([a-z_.]+) as /gm)].map((match) => match[1].replace(/\./g, '/'));

  it('drives every handler, because every one takes input from outside a trust boundary', () => {
    expect(INVENTORY.filter((entry) => entry.runtime !== 'node').map((entry) => entry.file).filter((file) => !imported.includes(file))).toEqual([]);
    expect(read('library/runtime.test.mjs')).toContain('../api/internal/library_runtime.mjs');
    expect(readFileSync(fileURLToPath(new URL('../../support/invoice-document-writer.ts', import.meta.url)), 'utf8')).toContain(
      'api/api/commands/finance/invoice_documents.mjs',
    );
  });

  it('drives no handler that no longer exists', () => {
    expect(imported.filter((file) => !byFile.has(file))).toEqual([]);
  });
});
