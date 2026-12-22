import type { Db } from '@/lib/db/types';
import { availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';

/**
 * The catalogue Feature each Finance operation requires. The database requires the same Feature in
 * the same command (`app.require_feature`; 20261222120000 and 20261222160000), so a screen that
 * offers an action and the command that performs it answer alike. Not permission: every action
 * still asks its own capability.
 */
export const FINANCE_FEATURES = {
  /** Issuing an invoice from any source, recording a payment, emailing an issued invoice. */
  invoicing: 'invoices',
  /** Building a quote: a customer quote from the catalog, or pricing existing Work in Finance. */
  quoting: 'quote_creation',
  /** Adding and changing one-off catalog items and how they are delivered. */
  priceBook: 'price_book',
  /** Recurring items, their prices, usage prices and add-ons. */
  recurringItems: 'recurring_items',
  /** Creating and changing subscriptions and their agreed prices. */
  subscriptions: 'subscriptions',
  /** Recording, correcting, classifying and reading expenses. */
  expenses: 'expenses',
} as const;

/** The Features this business holds now: the authoritative resolver's answer (`app.feature_available` in the database). */
export async function financeFeatures(db: Db, organizationId: string): Promise<ReadonlySet<string>> {
  return availableFeatureKeys(await organizationResolvedFeatureStates(db, { organizationId }));
}
