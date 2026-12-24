import { Button } from '@/components/controls/button';
import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import { getPublicDb } from '@/lib/db/public';
import { DomainError } from '@/lib/domain/errors';
import { signOut } from '@/lib/domain/identity/credentials';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { listMyOrganizations } from '@/lib/domain/tenancy/organizations';
import { callerOperatingOrganization } from '@/lib/domain/platform/operating-organization';
import { getPublishedGoldHomepage } from '@/lib/domain/public-site/cached';
import { PLATFORM_NAME } from '@/lib/brand';
import { organizationHomeHref } from '@/lib/navigation/workspaces';
import { firstReviewHref, readLastOrganizationId, resolveOrganizationsLanding } from '@/lib/route/landing';
import { Welcome } from '@/features/tenancy/welcome';
import { AccountAppearance } from '@/features/appearance/account-appearance';

export const dynamic = 'force-dynamic';

async function signOutAction() {
  'use server';
  const db = await getDb();
  await signOut(db);
  redirect('/login');
}

/**
 * Where a sign-in lands, and the welcome for somebody with no business yet. It is not a directory
 * of businesses and not how anyone switches context — the context switcher links straight to a
 * business. Anyone with a business is sent into it, always: nothing remembered from the public
 * site can keep a member here. A member founds another business only with New business in the app.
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
  if (landing.kind === 'enter') {
    redirect(await firstReviewHref(db, landing) ?? organizationHomeHref(landing.organizationId, landing.operationalState));
  }

  const [{ data }, site] = await Promise.all([db.auth.getUser(), getPublishedGoldHomepage().catch(() => null)]);
  // GildOps' own brand, as its sign-in screens wear it; the plain name when the homepage cannot be read.
  const logoUrl = site?.brand.logoPath
    ? getPublicDb().storage.from('brand').getPublicUrl(site.brand.logoPath).data.publicUrl
    : null;

  return (
    <AccountAppearance brand={site?.brand}>
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-8 px-4 py-6 sm:py-10">
        <header className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            {logoUrl ? (
              // Organization-owned bytes in the public brand bucket; the host is deployment data.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="max-h-7 max-w-24 object-contain" />
            ) : null}
            {PLATFORM_NAME}
          </span>
          <form action={signOutAction}>
            <Button type="submit" tone="text" size="small">Log out</Button>
          </form>
        </header>
        <main className="flex flex-1 flex-col justify-center pb-[10vh]">
          <Welcome email={data.user?.email ?? ''} />
        </main>
      </div>
    </AccountAppearance>
  );
}
