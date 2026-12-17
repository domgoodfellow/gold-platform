import { formatPhoneForDisplay } from '@/lib/display/phone';
import type { OutboundLine } from '@/lib/application/communications/calling-options';
import { OUTBOUND_USE_CALLS, type NumberPurpose, type OutboundUse } from '@/lib/domain/reception/numbers';

/**
 * The words for an outbound line, shared by the Dialer and the pop-out window so the two never
 * describe one choice two ways. Nothing here chooses a number: the server resolves it, and these
 * say what it resolved and why.
 */

/** Why Automatic uses the number it does, by the reason the server gives. */
export const AUTOMATIC_REASON: Record<OutboundLine['source'], string> = {
  original: 'The number the call being returned used',
  preference: 'The number you chose to call from',
  member_default: 'Your default number',
  member: 'Selected from your assigned numbers',
  organization_default: 'The business’s default number',
  shared: 'Selected from the shared numbers',
};

/** What kind of call the server says this is. */
export const OUTBOUND_USE_LABEL: Record<OutboundUse, string> = {
  callback: 'Return call',
  service: 'Customer call',
  sales: 'Sales call',
};

export const LINE_GROUP_LABEL: Record<OutboundLine['group'], string> = {
  assigned: 'Your numbers',
  shared: 'Shared numbers',
};

/** A purpose worth naming beside a number; a general number has nothing to add. */
const PURPOSE_WORD: Partial<Record<NumberPurpose, string>> = {
  main: 'Main line',
  reception: 'Reception',
  sales: 'Sales',
  support: 'Support',
};

/** A number with the business's own name for it, when it has one, and its purpose. */
export function lineLabel(line: Pick<OutboundLine, 'e164' | 'label'> & { purpose?: NumberPurpose }): string {
  const number = line.label ? `${line.label} · ${formatPhoneForDisplay(line.e164)}` : formatPhoneForDisplay(line.e164);
  const purpose = line.purpose ? PURPOSE_WORD[line.purpose] : undefined;
  return purpose && purpose !== line.label ? `${number} · ${purpose}` : number;
}

/** Why a number cannot place this call, in a few words beside it. Null when it can. */
export function lineRefusal(line: Pick<OutboundLine, 'eligible' | 'refusal'>, use: OutboundUse | null | undefined): string | null {
  if (line.eligible) return null;
  if (line.refusal === 'restricted') return 'Paused';
  return `Not for ${OUTBOUND_USE_CALLS[use ?? 'sales']}`;
}
