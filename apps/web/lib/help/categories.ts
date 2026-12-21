/**
 * The categories Help is browsed by, in the order they are shown. A category with no published
 * article is not shown. An article's `category` must name one of these keys.
 */
export const HELP_CATEGORIES = [
  { key: 'getting-started', label: 'Getting started' },
  { key: 'crm', label: 'CRM' },
  { key: 'communications', label: 'Communications' },
  { key: 'work', label: 'Work and scheduling' },
  { key: 'finance', label: 'Finance' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'support', label: 'Support' },
  { key: 'ai', label: 'AI' },
  { key: 'automations', label: 'Automations' },
  { key: 'studio', label: 'Studio' },
  { key: 'library', label: 'Library' },
  { key: 'integrations', label: 'Integrations' },
  { key: 'account', label: 'Account and organization settings' },
] as const;

export type HelpCategoryKey = (typeof HELP_CATEGORIES)[number]['key'];

export function isHelpCategory(value: string): value is HelpCategoryKey {
  return HELP_CATEGORIES.some((category) => category.key === value);
}

export function helpCategoryLabel(key: HelpCategoryKey): string {
  return HELP_CATEGORIES.find((category) => category.key === key)!.label;
}
