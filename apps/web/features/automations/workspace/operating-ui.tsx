
/**
 * One word for each state a run, a step or a message can be in. Accepted, delivered and uncertain stay
 * apart: the email service taking a message is not the message arriving.
 */
const STATE_LABEL: Record<string, string> = {
  done: 'Completed', failed: 'Failed', skipped: 'Nothing to do', withheld: 'Withheld', undone: 'Undone',
  queued: 'Queued', sending: 'Sending', sent: 'Accepted', uncertain: 'Uncertain',
  delivered: 'Delivered', delayed: 'Delayed', bounced: 'Bounced', complained: 'Marked as spam', rejected: 'Rejected',
};

export function AutomationState({ value }: { value: string }) {
  const color =
    ['failed', 'uncertain', 'bounced', 'complained', 'rejected'].includes(value)
      ? 'bg-danger/10 text-danger'
      : ['done', 'delivered', 'Enabled'].includes(value)
        ? 'bg-success/10 text-success'
        : 'bg-secondary text-subtle';
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${color}`}
    >
      {STATE_LABEL[value] ?? value}
    </span>
  );
}
export function automationTime(at: string, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(at));
}
export function automationDiagnostic(detail: string | null) {
  if (!detail) return 'No detail recorded';
  if (/may not move from status|status transition/i.test(detail))
    return 'That stage change is not allowed. Check the moves allowed between stages.';
  if (/overlap|exclusion constraint/i.test(detail))
    return 'Scheduling conflict. The proposed change overlaps an existing commitment.';
  if (/customer.*(missing|no|not)|no customer/i.test(detail))
    return 'Customer context is missing. Attach a Customer or add a Customer condition.';
  return detail;
}
