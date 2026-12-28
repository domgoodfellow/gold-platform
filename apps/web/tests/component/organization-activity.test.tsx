// @vitest-environment jsdom
import {cleanup,render,screen,within,waitFor,fireEvent} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {TooltipProvider} from '@/components/ui/tooltip';
import {OrganizationActivity} from '@/features/timeline/organization-activity';
import {loadOrganizationActivityAction} from '@/features/timeline/organization-activity-actions';
import {WorkspaceRailProvider,PagePanel,SupportTrigger,useWorkspaceRail} from '@/components/panels/workspace-right-rail';
import {SupportRegistrar} from '@/components/panels/support-registrar';
import {ShellLayoutProvider} from '@/components/layout/shell-layout-context';
/** The opener as a plain button; the account menu's row calls the same function. */
function OrganizationActivityTrigger() {
  const { showActivity, activityPanelId, toggleActivity } = useWorkspaceRail();
  return <button type="button" aria-label="Organization activity" aria-expanded={showActivity} aria-controls={activityPanelId} onClick={() => toggleActivity()} />;
}
vi.mock('@/features/timeline/organization-activity-actions',()=>({loadOrganizationActivityAction:vi.fn()}));
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect(){}});Object.defineProperty(window,'matchMedia',{configurable:true,value:vi.fn().mockImplementation((query:string)=>({matches:query.includes('768')||query.includes('1280'),media:query,addEventListener:vi.fn(),removeEventListener:vi.fn()}))});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const ready={state:'ready' as const,data:{entries:[],more:false,limited:false}};
describe('organization Activity utility',()=>{
 it('isolates remembered Activity widths by account and ignores invalid preferences',async()=>{
  vi.mocked(loadOrganizationActivityAction).mockResolvedValue(ready);
  window.localStorage.setItem('gold.page-drawer.width.v1.account-a.organization.activity','600');
  window.localStorage.setItem('gold.page-drawer.width.v1.account-b.organization.activity','9999');
  const host=(scope:string)=><ShellLayoutProvider value={{open:true,viewport:'desktop',preferenceScope:scope}}><TooltipProvider><WorkspaceRailProvider organizationActivity={<OrganizationActivity organizationId="org" timezone="UTC"/>}><OrganizationActivityTrigger/><PagePanel/></WorkspaceRailProvider></TooltipProvider></ShellLayoutProvider>;
  const a=render(host('account-a'));
  const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Organization activity'}));
  expect(screen.getByRole('separator',{name:'Resize activity'})).toHaveAttribute('aria-valuenow','600');
  a.unmount();
  render(host('account-b'));
  await user.click(screen.getByRole('button',{name:'Organization activity'}));
  expect(screen.getByRole('separator',{name:'Resize activity'})).toHaveAttribute('aria-valuenow','448');
  expect(window.localStorage.getItem('gold.page-drawer.width.v1.account-a.organization.activity')).toBe('600');
 });
 it('connects Contacts Activity to the organization feed, with context, Back, resize and restore',async()=>{
  vi.mocked(loadOrganizationActivityAction).mockResolvedValue(ready);
  window.localStorage.clear();
  render(<ShellLayoutProvider value={{open:true,viewport:'desktop',preferenceScope:'account-a'}}><TooltipProvider><WorkspaceRailProvider organizationActivity={<OrganizationActivity organizationId="org" timezone="UTC"/>}><OrganizationActivityTrigger/><SupportTrigger mode="activity"/><SupportRegistrar mode="activity" title="Contact activity" activityContext={{label:'Contacts',scope:'customers'}}>Legacy contact feed</SupportRegistrar><PagePanel/></WorkspaceRailProvider></TooltipProvider></ShellLayoutProvider>);
  const user=userEvent.setup();
  const trigger=screen.getByRole('button',{name:'Activity'});
  await user.click(trigger);
  const panel=await screen.findByRole('dialog',{name:'Organization activity'});
  await within(panel).findByText('Nothing recorded here yet.');
  expect(loadOrganizationActivityAction).toHaveBeenLastCalledWith('org',20,{scope:'customers'});
  expect(trigger).toHaveAttribute('aria-pressed','true');
  expect(screen.queryByText('Legacy contact feed')).toBeNull();
  expect(within(panel).getByRole('heading',{name:'Activity: Contacts'})).toBeInTheDocument();
  const handle=within(panel).getByRole('separator',{name:'Resize activity'});
  fireEvent.keyDown(handle,{key:'ArrowLeft'});
  expect(handle).toHaveAttribute('aria-valuenow','472');
  expect(window.localStorage.getItem('gold.page-drawer.width.v1.account-a.organization.activity')).toBe('472');
  await user.click(within(panel).getByRole('button',{name:'Expand panel'}));
  expect(panel).toHaveAttribute('data-presentation','expanded');
  expect(window.localStorage.getItem('gold.page-drawer.width.v1.account-a.organization.activity')).toBe('472');
  await user.click(within(panel).getByRole('button',{name:'Restore panel size'}));
  expect(within(panel).getByRole('separator',{name:'Resize activity'})).toHaveAttribute('aria-valuenow','472');
  fireEvent.doubleClick(within(panel).getByRole('separator',{name:'Resize activity'}));
  expect(window.localStorage.getItem('gold.page-drawer.width.v1.account-a.organization.activity')).toBeNull();
  await user.click(within(panel).getByRole('button',{name:'Back to all activity'}));
  await within(panel).findByText('Nothing recorded yet.');
  expect(loadOrganizationActivityAction).toHaveBeenLastCalledWith('org',20);
  await user.click(within(panel).getByRole('button',{name:'Close'}));
  expect(trigger).toHaveFocus();
 });
 it('uses fullscreen Activity on a phone and omits Expand',async()=>{
  const original=window.innerWidth;
  Object.defineProperty(window,'innerWidth',{configurable:true,value:390});
  try {
   vi.mocked(loadOrganizationActivityAction).mockResolvedValue(ready);
   render(<TooltipProvider><WorkspaceRailProvider organizationActivity={<OrganizationActivity organizationId="org" timezone="UTC"/>}><OrganizationActivityTrigger/><PagePanel/></WorkspaceRailProvider></TooltipProvider>);
   await userEvent.setup().click(screen.getByRole('button',{name:'Organization activity'}));
   const panel=await screen.findByRole('dialog',{name:'Organization activity'});
   expect(panel).toHaveAttribute('data-presentation','fullscreen');
   expect(within(panel).queryByRole('button',{name:'Expand panel'})).toBeNull();
  } finally { Object.defineProperty(window,'innerWidth',{configurable:true,value:original}); }
 });
 it('is lazy and independent of a page Activity panel, preserving its draft and returning keyboard focus',async()=>{
  vi.mocked(loadOrganizationActivityAction).mockResolvedValue(ready);
  render(<TooltipProvider><WorkspaceRailProvider organizationActivity={<OrganizationActivity organizationId="org" timezone="UTC"/>}><OrganizationActivityTrigger/><SupportTrigger mode="activity"/><SupportRegistrar mode="activity" title="CRM activity"><label>Draft<input aria-label="Draft" defaultValue="Keep this"/></label></SupportRegistrar><PagePanel/></WorkspaceRailProvider></TooltipProvider>);
  expect(loadOrganizationActivityAction).not.toHaveBeenCalled();const user=userEvent.setup();
  await user.click(screen.getByRole('button',{name:'Activity'}));await expect(screen.findByRole('dialog',{name:'CRM activity'})).resolves.toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Organization activity'}));const panel=await screen.findByRole('dialog',{name:'Organization activity'});
  expect(panel).toHaveAttribute('aria-modal','false');await within(panel).findByText('Nothing recorded yet.');expect(loadOrganizationActivityAction).toHaveBeenCalledWith('org',20);
  await user.keyboard('{Escape}');expect(screen.queryByRole('dialog',{name:'Organization activity'})).toBeNull();expect(screen.getByRole('button',{name:'Organization activity'})).toHaveFocus();
  expect(screen.getByRole('textbox',{name:'Draft'})).toHaveValue('Keep this');
 });
 it('shows unavailable distinctly from empty, retries, and follows bounded load-more requests',async()=>{
  vi.mocked(loadOrganizationActivityAction).mockResolvedValueOnce({state:'unavailable'}).mockResolvedValueOnce({state:'ready',data:{entries:[{id:'1',occurredAt:'2026-11-16T12:00:00Z',action:'work_item.created',description:'Work created: Authorized',actorName:'Owner',context:'Work',href:'/organizations/org/work/w1'}],more:true,limited:false}}).mockResolvedValue(ready);
  render(<OrganizationActivity organizationId="org" timezone="UTC"/>);expect(screen.getByRole('status')).toHaveTextContent('Loading activity');
  await screen.findByText('Activity is unavailable.');expect(screen.queryByText('Nothing recorded yet.')).toBeNull();const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'Try again'}));
  const link=await screen.findByRole('link',{name:'Work created: Authorized'});expect(link).toHaveAttribute('href','/organizations/org/work/w1');expect(screen.getByText('Owner')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Load more'}));await waitFor(()=>expect(loadOrganizationActivityAction).toHaveBeenLastCalledWith('org',40));
 });
 it('opens narrowed from a record, says what it shows, and clears back to everything',async()=>{
  vi.mocked(loadOrganizationActivityAction).mockResolvedValue(ready);
  function OpenFromContact(){const {openActivity}=useWorkspaceRail();return <button type="button" onClick={()=>openActivity({label:'Ada Lovelace',entity:{type:'customer',id:'c1'}})}>View all activity</button>;}
  render(<TooltipProvider><WorkspaceRailProvider organizationActivity={<OrganizationActivity organizationId="org" timezone="UTC"/>}><OrganizationActivityTrigger/><OpenFromContact/><PagePanel/></WorkspaceRailProvider></TooltipProvider>);
  const user=userEvent.setup();await user.click(screen.getByRole('button',{name:'View all activity'}));
  const panel=await screen.findByRole('dialog',{name:'Organization activity'});
  await within(panel).findByText('Nothing recorded here yet.');expect(panel).toHaveTextContent('Showing Ada Lovelace');
  expect(loadOrganizationActivityAction).toHaveBeenCalledWith('org',20,{entity:{type:'customer',id:'c1'}});
  await user.click(within(panel).getByRole('button',{name:'Clear filter: Ada Lovelace'}));
  await within(panel).findByText('Nothing recorded yet.');expect(panel).not.toHaveTextContent('Showing');expect(loadOrganizationActivityAction).toHaveBeenLastCalledWith('org',20);
  // The header utility always opens the whole organization, never a filter left from a record.
  await user.click(screen.getByRole('button',{name:'View all activity'}));await within(panel).findByText('Nothing recorded here yet.');
  await user.click(screen.getByRole('button',{name:'Organization activity'}));await user.click(screen.getByRole('button',{name:'Organization activity'}));
  await within(await screen.findByRole('dialog',{name:'Organization activity'})).findByText('Nothing recorded yet.');
 });
});
