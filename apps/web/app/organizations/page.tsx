import { Hint } from '@/components/controls/inputs';
import { PageHeading } from '@/components/surfaces/section';
import { Button } from '@/components/controls/button';
import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { signOut } from '@/lib/domain/identity/credentials';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { listMyOrganizations } from '@/lib/domain/tenancy/organizations';
import { callerOperatingOrganization } from '@/lib/domain/platform/operating-organization';
import { organizationHomeHref } from '@/lib/navigation/workspaces';
import { firstReviewHref, readLastOrganizationId, resolveOrganizationsLanding } from '@/lib/route/landing';
import { CreateBusinessForm, type FoundingPlan } from '@/features/tenancy/create-business-form';
import { publicPlanCatalog } from '@/lib/domain/catalogue/public-catalog';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { readChosenPlan } from '@/lib/route/chosen-plan';
import { AccountAppearance } from '@/features/appearance/account-appearance';

export const dynamic = 'force-dynamic';

async function signOutAction() {
  'use server';
  const db = await getDb();
  await signOut(db);
  redirect('/login');
}

/**
 * Where a sign-in lands, and where somebody with no business yet founds their first. It is not a
 * directory of businesses and not how anyone switches context — the context switcher links
 * straight to a business. Anyone with a business is sent into it, so what this
 * page renders is only the founding form.
 */
export default async function OrganizationsPage() {
  const db = await getDb();

  // The proxy already turned anonymous callers away, and this still runs. That is the
  // point: a redirect is not the authorization boundary (`docs/security.md`). If the
  // matcher were misconfigured tomorrow, this guard and RLS would both still hold.
  try {
    await requireActor(db);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'auth.required') {
      redirect('/login');
    }
    throw error;
  }

  // Which of an identity's real memberships this page lands in by default: GildOps' operating
  // organization first for its members, else the business last worked in, else the first.
  // Platform authority is not an input; Administration is a context of GildOps' organization.
  // `resolveOrganizationsLanding` remains pure so `landing.test.ts` can exercise every combination
  // with no session and no database.
  const [organizations, preferredOrganization] = await Promise.all([listMyOrganizations(db), callerOperatingOrganization(db)]);
  const landing = resolveOrganizationsLanding({
    organizations,
    preferredOrganizationId: preferredOrganization?.id,
    lastOrganizationId: await readLastOrganizationId(),
  });

  const plan = await foundingPlan(db);

  // A plan chosen on Pricing founds a new business here, even for someone who already runs one.
  if (landing.kind === 'enter' && !plan) {
    redirect(await firstReviewHref(db, landing) ?? organizationHomeHref(landing.organizationId, landing.operationalState));
  }

  return (
    <AccountAppearance><main className="mx-auto w-full max-w-2xl p-8">
      <div className="flex items-baseline justify-between">
        <PageHeading>Set up your business</PageHeading>
        <form action={signOutAction}>
          <Button type="submit" tone="text" size="small">
            Log out
          </Button>
        </form>
      </div>

      {/* **Founding is open again, and both doors are now open at once** (the one-creation-path rule, amended). This
          page used to end here, with a sentence saying businesses are set up *for* you and
          nothing to press — which meant somebody who signed up had no way forward at all. The
          argument for closing it was about the *quality* of a self-served business, and what it
          actually produced was a door with nothing behind it. */}
      <div className="mt-3 max-w-prose">
        <p className="text-base opacity-80">
          Two questions and yours exists. Everything else — what you call your work, how a job
          moves, what you charge — comes next, and none of it is set in stone.
        </p>

        <CreateBusinessForm plan={plan} />

        {/* Quieter than the form and below it, because it applies to a minority of readers and
            the ones it does not apply to should not have to read past it to reach the fields. */}
        <Hint weight="subtle" className="mt-10 border-t border-border pt-4">
          Spoken to us about being set up already? Yours will appear here as soon as it exists
          — there is no need to make a second one.
        </Hint>
      </div>
    </main></AccountAppearance>
  );
}

/** The plan chosen on Pricing, while it is still offered at a monthly list price. */
async function foundingPlan(db: Db): Promise<FoundingPlan | null> {
  const chosen = await readChosenPlan();
  if (!chosen) return null;
  const plan = (await publicPlanCatalog(db)).find((entry) => entry.key === chosen.planKey && entry.kind === 'plan');
  const price = plan?.prices.find((entry) => entry.billingInterval === 'month');
  if (!plan || !price) return null;
  return { ...chosen, label: plan.label, price: formatMoney(price.amountMinor, price.currency) };
}
