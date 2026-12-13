import Link from 'next/link';
import { ProviderOperationHistory } from './providers/operation-history';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { WorkspaceHome } from '@/components/patterns/workspace-home';
import { AdministrationLandingTitle } from './landing-title';
import { EmptyState, SectionHeader } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { Widget, WidgetGrid } from '@/components/display/widget';
import type { AdministrationDashboard } from '@/lib/application/administration/platform-overview';
import { VERIFICATION_LABEL, verificationTone } from './providers/labels';

/** Operational facts first; each projection and destination retains its own authority. */
export function PlatformOverview({ goldId,summary,providers,destinations,operations}: AdministrationDashboard & { goldId: string }) {
  const mayOpen = (path:string) => destinations.some(destination=>destination.path===path);
  const failures = summary ? summary.failures.operational+summary.failures.providerReconciliation : null;
  const accountFindings = providers?.accounts.filter(account=>account.status==='active' && account.verificationState!=='verified') ?? [];
  const bindingFailures = providers?.failedBindings ?? null;
  return <WorkspaceHome title={<AdministrationLandingTitle />} crumbs={platformAncestry(goldId,'overview')}>
    {summary||providers?<WidgetGrid role="region" aria-label="Operational summary">
      {summary ? <>
        <Widget title="Organizations" value={summary.organizations.total}
          note={`${summary.organizations.live} live; ${summary.organizations.settingUp} setting up`}
          href={mayOpen('organizations')?platformHref(goldId,'organizations'):undefined} />
        <Widget title="Operational findings" value={failures}
          note={`${summary.failures.operational} operational; ${summary.failures.providerReconciliation} reconciliation`}
          href={platformHref(goldId,'failures')} />
      </> : null}
      {providers ? <>
        <Widget title="Verified accounts" value={providers.verifiedAccounts}
          note="Account verification only."
          href={platformHref(goldId,'providers')} />
        <Widget title="Provisioning failures" value={bindingFailures} href={platformHref(goldId,'providers')} />
      </> : null}
    </WidgetGrid>:null}
    {providers ? <Card as="section" aria-label="Account findings">
      <SectionHeader title="Account findings" />
      <DataTable rows={Object.assign(accountFindings.slice(0,8),{total:providers.findingsTotal})} rowKey={account=>account.id} empty="No account verification requires attention."
        columns={[
          {key:'account',header:'Account',emphasis:'primary',cell:account=><Link className="block max-w-64 whitespace-normal break-words font-medium underline-offset-4 hover:underline [overflow-wrap:anywhere]" href={platformHref(goldId,`providers/${account.providerKey}?account=${account.id}&configure=1`)}>{account.label}</Link>},
          {key:'verification',header:'Verification',cell:account=>{const state=account.verificationState as keyof typeof VERIFICATION_LABEL;return <Badge tone={verificationTone(state)}>{VERIFICATION_LABEL[state]??'Not verified'}</Badge>;}},
          {key:'finding',header:'Finding',cell:account=><span className="block max-w-prose whitespace-normal break-words [overflow-wrap:anywhere]">{account.verificationError??(account.credentialSetAt?'Verify the stored credential.':'Set a credential before verification.')}</span>},
        ]} />
    </Card> : null}
    {providers ? <ProviderOperationHistory goldId={goldId} accounts={providers.accounts} operations={operations} /> : null}
    {summary ? <Card as="section">
      <SectionHeader title="Recently provisioned" />
      <DataTable rows={summary.organizations.recent} rowKey={organization=>organization.id} empty="No organization has been provisioned."
        columns={[
          {key:'name',header:'Organization',emphasis:'primary',cell:organization=>mayOpen('organizations')?<Link className="block max-w-64 whitespace-normal break-words font-medium underline-offset-4 hover:underline [overflow-wrap:anywhere]" href={platformHref(goldId,`organizations/${organization.id}`)}>{organization.name}</Link>:organization.name},
          {key:'state',header:'Lifecycle',cell:organization=><Badge>{organization.operationalState==='live'?'Live':'Setting up'}</Badge>},
          {key:'activity',header:'Last activity',cell:organization=>organization.lastActivityAt?new Date(organization.lastActivityAt).toLocaleString('en-CA',{timeZone:organization.timezone}):'Nothing recorded'},
        ]} />
    </Card> : null}
    {!summary&&!providers ? <Card><EmptyState>No operational summaries are available for your permissions.</EmptyState></Card> : null}
  </WorkspaceHome>;
}
