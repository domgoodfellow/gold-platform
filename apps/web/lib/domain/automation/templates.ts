import { readAutomationCollection } from './monitoring';
import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';

/**
 * What a business says to its customers, and what it has said.
 *
 * **Not one word here belongs to the platform.** `docs/product.md` forbids hardcoding a claim a
 * business makes about itself; a message arriving in somebody's inbox with that business's name
 * on it is the strongest form of such a claim, stronger than a public page, because nobody chose
 * to open it. So a template is a row a business wrote, the resolver substitutes values and adds
 * nothing, and there is no preamble, signature or footer anywhere in this platform.
 *
 * The placeholders below are the platform's contribution and they are the whole of it: five
 * names for things a business already has. Anything else a business types is left exactly as
 * typed rather than blanked, because deleting somebody's sentence is worse than leaving a word
 * they will recognise as their own mistake.
 */

export const PLACEHOLDERS = [
  { token: '{{job}}', label: 'the job’s title' },
  { token: '{{business}}', label: 'this business’s name' },
  { token: '{{customer}}', label: 'the customer’s name' },
  { token: '{{status}}', label: 'the status the job is in' },
  {
    token: '{{when}}',
    label: 'when it is scheduled, in this business’s timezone',
  },
] as const;

export const CHANNELS = [
  { channel: 'email', label: 'by email' },
  { channel: 'sms', label: 'by text message' },
] as const;

export type Channel = (typeof CHANNELS)[number]['channel'];

export type MessageTemplate = {
  id: string;
  name: string;
  subject: string;
  body: string;
};

export type MessageDelivery = {
  id: string;
  ruleName: string;
  channel: Channel;
  recipient: string;
  subjectLine: string;
  body: string;
  /** `withheld`: never sent, because the business could no longer use Automations when it was due. */
  state: 'queued' | 'sending' | 'sent' | 'failed' | 'uncertain' | 'withheld';
  detail: string | null;
  queuedAt: string;
  /** When the email service accepted it, which is not when it arrived. */
  sentAt: string | null;
  /** What the email service reported afterwards; null until it reports. */
  providerState: 'delivered' | 'delayed' | 'bounced' | 'complained' | 'failed' | 'rejected' | null;
  providerStateAt: string | null;
  /** The run that queued it; null for messages from before runs were linked. */
  runId: string | null;
};

const NAME_MAX = 120;
const SUBJECT_MAX = 300;
const BODY_MAX = 4000;

export async function listMessageTemplates(
  db: Db,
  input: { organizationId: string },
): Promise<MessageTemplate[]> {
  return readAutomationCollection((from,to) => db.from('message_templates').select('id,name,subject,body').eq('organization_id',input.organizationId).order('name').order('id').range(from,to));

}

function checkText(input: {
  name: string;
  subject: string;
  body: string;
}): void {
  if (input.name.trim().length === 0) {
    throw new DomainError('A template needs a name.', 'messages.name_required');
  }
  if (input.name.trim().length > NAME_MAX) {
    throw new DomainError(
      `That name is longer than ${NAME_MAX} characters.`,
      'messages.name_too_long',
    );
  }
  if (input.subject.length > SUBJECT_MAX) {
    throw new DomainError(
      `That subject line is longer than ${SUBJECT_MAX} characters.`,
      'messages.subject_too_long',
    );
  }
  if (input.body.trim().length === 0) {
    throw new DomainError(
      'A template needs something to say.',
      'messages.body_required',
    );
  }
  if (input.body.trim().length > BODY_MAX) {
    throw new DomainError(
      `That message is longer than ${BODY_MAX} characters.`,
      'messages.body_too_long',
    );
  }
}

export async function createMessageTemplate(
  db: Db,
  input: {
    organizationId: string;
    name: string;
    subject: string;
    body: string;
  },
): Promise<string> {
  const actor = await requireActor(db);
  checkText(input);

  const { data, error } = await db
    .from('message_templates')
    .insert({
      organization_id: input.organizationId,
      name: input.name.trim(),
      subject: input.subject.trim(),
      body: input.body.trim(),
      created_by: actor.id,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new DomainError(
        'This business already has a template with that name.',
        'messages.name_taken',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot write messages here.',
        'messages.forbidden',
      );
    }
    throw fromDatabaseError(error, 'messages.create_failed');
  }

  return data.id;
}

/**
 * Change what a template says from now on.
 *
 * **It changes nothing that has been sent.** A delivery carries the finished words, resolved
 * once at the moment it was queued, so editing this cannot reach into somebody's inbox or into
 * the record of what they were told — the same protection a checklist template and a priced
 * line already have.
 */
export async function updateMessageTemplate(
  db: Db,
  input: { id: string; name: string; subject: string; body: string },
): Promise<void> {
  await requireActor(db);
  checkText(input);

  const { data, error } = await db
    .from('message_templates')
    .update({
      name: input.name.trim(),
      subject: input.subject.trim(),
      body: input.body.trim(),
    })
    .eq('id', input.id)
    .select('id');

  if (error) {
    if (error.code === '23505') {
      throw new DomainError(
        'This business already has a template with that name.',
        'messages.name_taken',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot change messages here.',
        'messages.forbidden',
      );
    }
    throw fromDatabaseError(error, 'messages.update_failed');
  }

  if ((data ?? []).length === 0) {
    throw new DomainError(
      'No such template here, or your role cannot change it.',
      'messages.not_found',
    );
  }
}

export async function deleteMessageTemplate(
  db: Db,
  input: { id: string },
): Promise<void> {
  await requireActor(db);

  const { data, error } = await db
    .from('message_templates')
    .delete()
    .eq('id', input.id)
    .select('id');

  if (error) {
    if (error.code === '23503') {
      // A rule still writes from it. Removing it silently would leave that rule failing every
      // time it ran, which is worse than refusing here where somebody can see why.
      throw new DomainError(
        'A rule still writes from this template. Remove that action first.',
        'messages.template_in_use',
      );
    }
    if (error.code === '42501') {
      throw new DomainError(
        'Your role cannot remove messages here.',
        'messages.forbidden',
      );
    }
    throw fromDatabaseError(error, 'messages.delete_failed');
  }

  if ((data ?? []).length === 0) {
    throw new DomainError(
      'No such template here, or your role cannot remove it.',
      'messages.not_found',
    );
  }
}

/**
 * What has actually been sent, and what is waiting.
 *
 * Read-only from every direction: written by the notify action, marked by the sender, and
 * editable by nobody. There is no update policy and no update grant for a member.
 */
export async function listMessageDeliveries(
  db: Db,
  input: {
    organizationId: string;
    subjectId?: string;
    failedOnly?: boolean;
    limit?: number;
    since?: string;
    until?: string;
    offset?: number;
    state?: string;
    search?: string;
    id?: string;
    runId?: string;
  },
): Promise<MessageDelivery[]> {
  let query = db
    .from('message_deliveries')
    .select(
      'id, rule_name, channel, recipient, subject_line, body, state, detail, queued_at, sent_at, provider_state, provider_state_at, run_id',
    )
    .eq('organization_id', input.organizationId)
    .order('queued_at', { ascending: false })
    .order('id', { ascending: false })
    .range(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 50) - 1);

  if (input.since) query = query.gte('queued_at', input.since);
  if (input.until) query = query.lt('queued_at', input.until);
  if (input.state && ['queued', 'sending', 'sent', 'failed', 'uncertain', 'withheld'].includes(input.state))
    query = query.eq('state', input.state);
  if (input.search)
    query = query.ilike('rule_name', `%${input.search.replace(/[%_]/g, '')}%`);
  if (input.id) query = query.eq('id', input.id);
  if (input.runId) query = query.eq('run_id', input.runId);
  if (input.subjectId) query = query.eq('subject_id', input.subjectId);
  if (input.failedOnly) query = query.eq('state', 'failed');

  const { data, error } = await query;

  if (error) {
    throw fromDatabaseError(error, 'messages.deliveries_failed');
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    ruleName: row.rule_name,
    channel: row.channel as Channel,
    recipient: row.recipient,
    subjectLine: row.subject_line,
    body: row.body,
    state: row.state as MessageDelivery['state'],
    detail: row.detail,
    queuedAt: row.queued_at,
    sentAt: row.sent_at,
    providerState: row.provider_state as MessageDelivery['providerState'],
    providerStateAt: row.provider_state_at,
    runId: row.run_id,
  }));
}
