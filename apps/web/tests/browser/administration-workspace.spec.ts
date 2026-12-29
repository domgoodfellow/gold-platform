import { chromium, expect, test, type Browser } from '@playwright/test';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { holdPlatformProviderTables, releasePlatformProviderTables } from '../support/exclusive';
import { createFixtureAccount } from './fixture-account';

test('Administration account disclosure and reduced-role workspaces', async () => {
  test.setTimeout(240_000);
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
  const identity = await fetch(base + '/api/e2e/instance', { headers: { 'x-e2e-instance-token': process.env.E2E_INSTANCE_TOKEN! } });
  if (!identity.ok) throw Error('Dedicated test-instance identity refused');
  const own = await identity.json();
  if (own.supabaseUrl !== process.env.SUPABASE_URL || own.providerSecrets.length) throw Error('Unsafe test target');
  const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const pg = new Client(process.env.SUPABASE_DB_URL); await pg.connect();
  await holdPlatformProviderTables(pg);
  const id = randomUUID(), role = randomUUID(), target = randomUUID();
  const password = `Synthetic-local-${randomUUID()}`, email = `credential-${randomUUID()}@example.test`;
  const credential = `synthetic-disclosure-${randomUUID()}`;
  let user: string | undefined, secret: string | undefined, browser: Browser | undefined;
  const extraAccounts: string[] = [], extraSecrets: string[] = [];
  const output = path.join(__dirname, '..', '..', '..', '..', '.artifacts', 'provider-credential'); fs.mkdirSync(output, { recursive: true });
  try {
    const org = (await pg.query('select operating_organization_id as id from public.platform_settings where singleton')).rows[0].id;
    if (!org) throw Error('Disposable stack has no operating organization');
    const created = await createFixtureAccount(admin, { email, password, email_confirm: true });
    if (created.error) throw created.error;
    user = created.data.user.id;
    await pg.query('insert into public.organizations(id,name,created_by) values($1,$2,$3)', [target, 'Administration acceptance target', user]);
    await pg.query("insert into public.roles(id,organization_id,name,capabilities,created_by) values($1,$2,'Credential browser fixture',array['organization.manage','customer.read'],$3)", [role,org,user]);
    await pg.query('insert into public.memberships(organization_id,user_id,role_id,created_by) values($1,$2,$3,$2)', [org,user,role]);
    await pg.query("insert into public.platform_staff(user_id,name,capabilities) values($1,'Credential browser fixture',array['platform.providers'])", [user]);
    secret = (await pg.query('select vault.create_secret($1) as id', [credential])).rows[0].id;
    await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,external_account_id,credential_kind,secret_id,credential_set_at) values($1,'twilio','Credential browser fixture',$2,'auth_token',$3,now())", [id,'AC'+'9'.repeat(32),secret]);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/login');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL(/\/organizations/, { timeout: 45000 });
    const sidebarComparisons: Record<string, {headingX:number;dashboardX:number;rowHeight:number;dashboardIcon:string}> = {};
    for (const [label,route] of [['CRM','crm'],['Administration','administration']]) {
      await page.goto(`${base}/organizations/${org}/${route}`);
      const sidebar = page.locator('[data-slot="sidebar"][data-state]').filter({visible:true});
      const toggle = page.locator('header').getByRole('button',{name:'Toggle Sidebar',exact:true});
      if (await sidebar.getAttribute('data-state') === 'collapsed') await toggle.click();
      await expect(sidebar).toHaveAttribute('data-state','expanded');
      const heading = sidebar.getByRole('heading',{name:label,exact:true});
      await expect(heading).toBeVisible();
      const dashboard = sidebar.getByRole('link',{name:'Dashboard',exact:true});
      for (const state of ['expanded','collapsed']) {
        if (state === 'collapsed') await toggle.click();
        await expect(sidebar).toHaveAttribute('data-state',state);
        await sidebar.evaluate(async element => {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          await Promise.all(element.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>undefined)));
        });
        const headingBox = await heading.locator('[data-workspace-icon]').boundingBox();
        const dashboardBox = await dashboard.locator('svg').boundingBox();
        const rowBox = await dashboard.boundingBox();
        if (!headingBox || !dashboardBox || !rowBox) throw Error('Sidebar icon geometry missing');
        expect(Math.abs(headingBox.x-dashboardBox.x)).toBeLessThanOrEqual(1);
        sidebarComparisons[`${label}-${state}`] = {headingX:headingBox.x,dashboardX:dashboardBox.x,rowHeight:rowBox.height,
          dashboardIcon:await dashboard.locator('svg').getAttribute('class') ?? ''};
        await sidebar.screenshot({path:path.join(output,`sidebar-${route}-${state}-1440.png`)});
      }
      await toggle.click();
    }
    for (const state of ['expanded','collapsed']) {
      expect(sidebarComparisons[`Administration-${state}`]).toEqual(sidebarComparisons[`CRM-${state}`]);
    }
    console.log(JSON.stringify({sharedSidebarIdentity:true,sharedDashboardIcon:true,sidebarComparisons}));
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const response = await page.goto(`${base}/organizations/${org}/administration/providers/twilio/configure?account=${id}`);
      if (!response) throw Error('Account navigation returned no response');
      if ((await response.text()).includes(credential)) throw Error('Credential present in initial server payload');
      await expect(page.getByRole('button', { name: 'Reveal', exact: true })).toBeVisible({ timeout: 45000 });
      const field = page.getByRole('textbox', { name: 'Stored credential, hidden' });
      await expect(field).toHaveValue('••••••••••••');
      const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
      if (geometry.scroll > geometry.width + 1) throw Error('Page overflows at ' + width);
      await page.screenshot({ path: path.join(output, `masked-${width}.png`), fullPage: true });
      await page.getByRole('button', { name: 'Reveal', exact: true }).click();
      await expect(page.getByRole('textbox', { name: 'Stored credential, revealed' })).toHaveValue(credential, { timeout: 20000 });
      await page.getByRole('button', { name: 'Hide', exact: true }).click();
      await expect(page.getByRole('textbox', { name: 'Stored credential, hidden' })).toHaveValue('••••••••••••');
      console.log(JSON.stringify({ viewport: width, initialPayloadSecretFree: true, revealAndHide: true, geometry }));
    }
    await page.getByRole('button', {name:'Disable account',exact:true}).click();
    await expect(page.getByRole('dialog', {name:'Disable account'})).toBeVisible();
    await page.getByRole('button', {name:'Cancel',exact:true}).click();
    if ((await pg.query('select status from public.platform_provider_accounts where id=$1',[id])).rows[0].status!=='active') throw Error('Cancel disabled the account');
    await page.getByRole('button', {name:'Disable account',exact:true}).click();
    await page.getByRole('dialog', {name:'Disable account'}).getByRole('button', {name:'Disable account',exact:true}).click();
    await expect(page.getByRole('button',{name:'Enable account',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Enable account',exact:true}).click();
    await expect(page.getByRole('button',{name:'Disable account',exact:true})).toBeVisible();
    for(const width of [1440,768,390]) {
      await page.setViewportSize({width,height:1000});
      await page.goto(`${base}/organizations/${org}/administration/providers/twilio?tab=subaccounts&account=${id}`);
      await expect(page.getByText('Verify this parent account before reading or reconciling it.').filter({visible:true})).toBeVisible();
      const tabs=page.getByRole('navigation',{name:'Twilio',exact:true});
      const tabLinks=await tabs.getByRole('link').evaluateAll(links=>links.map(link=>link.getAttribute('href')));
      if(!tabLinks.every(href=>href?.includes('account='+id))) throw Error('Twilio lost account context');
      const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
      if(geometry.scroll>geometry.width+1)throw Error('Twilio overflows at '+width);
      await page.screenshot({path:path.join(output,`twilio-blocked-${width}.png`),fullPage:true});
    }
    const missingAccount = randomUUID();
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio?tab=subaccounts&account=${missingAccount}`);
    await expect(page.getByText('The selected parent account is unavailable. Choose an account.').filter({visible:true})).toBeVisible();
    const missingLinks = await page.getByRole('navigation',{name:'Twilio',exact:true}).getByRole('link').evaluateAll(links=>links.map(link=>link.getAttribute('href')));
    expect(missingLinks.every(href=>href?.includes('account='+missingAccount))).toBe(true);
    for(const width of [1440,768,390]) {
      await page.setViewportSize({width,height:1000});
      await page.goto(`${base}/organizations/${org}/administration/organizations/${target}/providers`);
      const views=page.getByRole('navigation',{name:'Business',exact:true});
      await expect(views.getByRole('link',{name:'Providers',exact:true})).toBeVisible();
      if((await views.getByRole('link').count())!==1) throw Error('Provider operator received organization management tabs');
      if(await page.getByRole('link',{name:'Open business',exact:true}).count()) throw Error('Fabricated tenant operation link');
      expect(await page.locator(`a[href="/organizations/${org}/administration/organizations"]`).count()).toBe(0);
      const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
      if(geometry.scroll>geometry.width+1)throw Error('Organization provider view overflows at '+width);
      await page.screenshot({path:path.join(output,`organization-provider-${width}.png`),fullPage:true});
      console.log(JSON.stringify({organizationProviderView:width,independentPermissions:true,geometry}));
    }
    // Selection is independent of route authority and breadcrumb ancestry. No carrier mutation:
    // this target has no calling account, so acquisition shows its actionable blocker.
    const recordProviders = `${base}/organizations/${org}/administration/organizations/${target}/providers`;
    for (const fullAccess of [true, false]) {
      await pg.query('update public.platform_staff set capabilities=$2::text[] where user_id=$1', [user,
        fullAccess ? ['platform.providers', 'platform.organizations'] : ['platform.providers']]);
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const nested of [false, true]) {
          const response = await page.goto(recordProviders + (nested ? '/numbers' : ''));
          if (!response) throw Error('Organization provider navigation returned no response');
          expect(await response.text()).not.toContain(credential);
          const tabs = page.getByRole('navigation', { name: 'Business', exact: true });
          await expect(tabs.getByRole('link', { name: 'Providers', exact: true })).toHaveAttribute('aria-current', 'page');
          expect(await tabs.getByRole('link', { name: 'Overview', exact: true }).count()).toBe(fullAccess ? 1 : 0);
          if (width < 768) await page.locator('header').getByRole('button', { name: 'Menu', exact: true }).click();
          const ownerHref = `/organizations/${org}/administration/${fullAccess ? 'organizations' : 'providers'}`;
          expect(await page.locator(`a[href="${ownerHref}"][aria-current="page"]`).count()).toBeGreaterThan(0);
          if (!fullAccess) expect(await page.locator(`a[href="/organizations/${org}/administration/organizations"]`).count()).toBe(0);
          const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
          expect(geometry.scroll).toBeLessThanOrEqual(geometry.width + 1);
          await page.screenshot({ path: path.join(output, `provider-ownership-${fullAccess ? 'full' : 'provider'}-${nested ? 'acquisition' : 'record'}-${width}.png`), fullPage: true });
          if (width < 768) await page.keyboard.press('Escape');
        }
        await page.goBack();
        await expect(page).toHaveURL(recordProviders);
        await expect(page.getByRole('navigation', { name: 'Business', exact: true }).getByRole('link', { name: 'Providers', exact: true })).toHaveAttribute('aria-current', 'page');
      }
    }
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio/configure?account=${id}`);
    await page.getByRole('button', { name: 'Reveal', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hide', exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Stored credential, revealed' }).press('Escape');
    await expect(page.getByRole('textbox', { name: 'Stored credential, hidden' })).toHaveValue('••••••••••••');
    for(const providerKey of ['openai','anthropic','google','resend','vercel','voice_agent']) {
      if(!(await pg.query('select 1 from public.platform_providers where key=$1',[providerKey])).rowCount) continue;
      const accountId=randomUUID(), accountSecret=`synthetic-${providerKey}-${randomUUID()}`;
      const sid=(await pg.query('select vault.create_secret($1) as id',[accountSecret])).rows[0].id; extraSecrets.push(sid);
      await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,credential_kind,secret_id,credential_set_at) values($1,$2,$3,'api_key',$4,now())",[accountId,providerKey,`Synthetic ${providerKey} account`,sid]); extraAccounts.push(accountId);
      const response=await page.goto(`${base}/organizations/${org}/administration/providers/${providerKey}/configure?account=${accountId}`);
      if (!response) throw Error('Account navigation returned no response');
      if((await response.text()).includes(accountSecret))throw Error('Generic account credential entered initial payload');
      await expect(page.getByRole('button',{name:'Reveal',exact:true})).toBeVisible();
      await page.getByRole('button',{name:'Reveal',exact:true}).click();
      await expect(page.getByRole('textbox',{name:'Stored credential, revealed'})).toHaveValue(accountSecret);
      await page.getByRole('button',{name:'Hide',exact:true}).click();
      for(const width of [1440,768,390]) {
        await page.setViewportSize({width,height:1000});
        const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
        if(geometry.scroll>geometry.width+1)throw Error('Generic account overflows at '+width);
        await page.screenshot({path:path.join(output,`${providerKey}-account-${width}.png`),fullPage:true});
      }
      await page.goto(`${base}/organizations/${org}/administration/providers/${providerKey}`);
      await expect(page.getByRole('button',{name:'Add account',exact:true})).toBeVisible();
      if(providerKey==='openai') {
        const location=page.url();
        await page.getByRole('button',{name:'Add account',exact:true}).click();
        const dialog=page.getByRole('dialog',{name:'Add OpenAI account',exact:true});
        await expect(dialog).toBeVisible();
        expect(page.url()).toBe(location);
        const label=`Synthetic created account ${randomUUID()}`;
        await dialog.getByLabel('Account label').fill(label);
        await dialog.getByLabel('Credential',{exact:true}).fill(`synthetic-created-${randomUUID()}`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('alertdialog')).toBeVisible();
        await page.getByRole('button',{name:'Keep editing',exact:true}).click();
        await dialog.getByRole('button',{name:'Add account',exact:true}).click();
        await expect(dialog).toHaveCount(0);
        const created=(await pg.query('select id,secret_id from public.platform_provider_accounts where label=$1',[label])).rows[0];
        if(!created)throw Error('Account creation did not persist');
        extraAccounts.push(created.id);extraSecrets.push(created.secret_id);
        await expect(page.getByText(label,{exact:true}).filter({visible:true})).toBeVisible();
      }
      // An account row's Edit keeps the collection on screen: it opens the settings drawer for that
      // account, whose Full settings link is the same account's full page.
      const edit=page.getByRole('link',{name:`Edit Synthetic ${providerKey} account`,exact:true}).filter({visible:true});
      await expect(edit).toHaveAttribute('href',new RegExp(`/providers/${providerKey}\\?account=${accountId}&configure=1$`));
      await edit.click();
      await expect(page.getByRole('link',{name:'Full settings'})).toHaveAttribute('href',new RegExp(`/providers/${providerKey}/configure\\?account=${accountId}$`));
      await expect.poll(()=>new URL(page.url()).searchParams.get('configure')).toBeNull();
      console.log(JSON.stringify({genericProvider:providerKey,maskedReveal:true,accountManagement:true,contextualSettings:true,responsive:true}));
    }
    // Real local browser ? web action ? shared API ? database history, with a GET-only synthetic carrier.
    await page.setViewportSize({width:1440,height:1000});
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio/configure?account=${id}`);
    await page.getByRole('button',{name:'Verify connection',exact:true}).click();
    await expect.poll(async () => (await pg.query('select verification_state from public.platform_provider_accounts where id=$1',[id])).rows[0].verification_state).toBe('verified');
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio?tab=organizations&account=${id}`);
    await page.getByRole('button',{name:'Reconcile with Twilio',exact:true}).click();
    await expect.poll(async () => (await pg.query("select count(*)::int as n from public.events where entity_id=$1 and action='provider.account_checked'",[id])).rows[0].n).toBe(2);
    await expect(page.getByRole('button',{name:'Reconcile with Twilio',exact:true})).toBeEnabled({timeout:20000});
    await page.reload();
    const retained=page.getByRole('region',{name:'Recent operations',exact:true});
    await expect(retained.getByText('Reconcile account',{exact:true}).filter({visible:true})).toBeVisible();
    await expect(retained.getByText('Verify connection',{exact:true}).filter({visible:true})).toBeVisible();
    const records=(await pg.query("select actor_id,organization_id,payload from public.events where entity_id=$1 and action='provider.account_checked' order by occurred_at",[id])).rows;
    expect(records.map(row=>row.payload.result.operation)).toEqual(['verify','reconcile']);
    expect(records.map(row=>row.payload.result.outcome)).toEqual(['succeeded','succeeded']);
    if(records.some(row=>row.actor_id!==user||row.organization_id!==org||row.payload.trigger!=='human'))throw Error('Check provenance lost');
    expect(JSON.stringify(records)).not.toContain(credential);
    for(const width of [1440,768,390]) {
      await page.setViewportSize({width,height:1000});
      await page.goto(`${base}/organizations/${org}/administration/providers/twilio?tab=overview&account=${id}`);
      await expect(page.getByRole('region',{name:'Recent operations',exact:true})).toBeVisible();
      await page.screenshot({path:path.join(output,`retained-checks-${width}.png`),fullPage:true});
      await page.getByRole('navigation',{name:'Twilio',exact:true}).getByRole('link',{name:'Resources',exact:true}).click();
      await expect(page.getByRole('heading',{name:'Resources',exact:true})).toBeVisible();
      expect(page.url()).toContain('account='+id);
      const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
      expect(size.scroll).toBeLessThanOrEqual(size.width+1);
    }
    console.log(JSON.stringify({sharedChecks:true,retainedAfterRefresh:true,trigger:'human',providerEvidence:'simulated GET only'}));
    await page.goto(`${base}/organizations/${org}/administration/providers/deepgram`);
    if(await page.getByRole('button',{name:'Add account',exact:true}).count())throw Error('Unsupported account adapter was offered');
    await pg.query("insert into public.account_appearance_preferences(user_id,appearance,density) values($1,'dark','compact') on conflict(user_id) do update set appearance='dark',density='compact'",[user]);
    await pg.query("insert into public.app_style_settings(organization_id,preset) values($1,'expressive') on conflict(organization_id) do update set preset='expressive'",[org]);
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio/configure?account=${id}`);
    await expect(page.locator('[data-visual-preset="expressive"]').first()).toBeVisible();
    for(const width of [1440,768,390]) {
      await page.setViewportSize({width,height:1000});
      await page.screenshot({path:path.join(output,`appearance-dark-${width}.png`),fullPage:true});
    }
    await pg.query('delete from public.account_appearance_preferences where user_id=$1',[user]);
    await pg.query('delete from public.app_style_settings where organization_id=$1',[org]);
    const caller = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, {auth:{persistSession:false,autoRefreshToken:false}});
    const signedIn = await caller.auth.signInWithPassword({email,password});
    if (signedIn.error || !signedIn.data.session) throw Error('Synthetic API caller could not sign in');
    const apiBase = new URL(process.env.GOLD_API_URL!);
    if (!['localhost','127.0.0.1','[::1]'].includes(apiBase.hostname)) throw Error('API must be on loopback');
    const apiReveal = await fetch(new URL('/providers/operate',apiBase), {method:'POST',
      headers:{Authorization:`Bearer ${signedIn.data.session.access_token}`,'Content-Type':'application/json'},
      body:JSON.stringify({account_id:id,operation:'reveal_credential',arguments:{}})});
    expect(apiReveal.status).toBe(200);
    expect(apiReveal.headers.get('cache-control')).toBe('no-store');
    expect((await apiReveal.json()).secret).toBe(credential);
    const rpcReveal = await fetch(new URL('/rest/v1/rpc/reveal_provider_account_credential',process.env.SUPABASE_URL!), {method:'POST',
      headers:{Authorization:`Bearer ${signedIn.data.session.access_token}`,apikey:process.env.SUPABASE_ANON_KEY!,'Content-Type':'application/json'},
      body:JSON.stringify({p_account_id:id})});
    expect(rpcReveal.status).toBe(200);
    expect(rpcReveal.headers.get('cache-control')).toBe('no-store');
    expect(await rpcReveal.json()).toBe(credential);
    for (const mode of ['provider', 'health']) {
      if (mode === 'health') await pg.query("update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", [user]);
      for (const width of [1440,768,390]) {
        await page.setViewportSize({width,height:1000});
        await page.goto(`${base}/organizations/${org}/administration`);
        await expect(page.getByRole('region', {name:'Operational summary'})).toBeVisible();
        if (!page.url().endsWith('/administration')) throw Error('Dashboard redirected a limited operator');
        const restricted=page.locator(`a[href*='/administration/organizations'],a[href*='/administration/developer']`);
        if (await restricted.count()) throw Error('Dashboard offered an unauthorized destination');
        const geometry=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
        if(geometry.scroll>geometry.width+1) throw Error('Dashboard overflows at '+width);
        await page.screenshot({path:path.join(output,`dashboard-${mode}-${width}.png`),fullPage:true});
        console.log(JSON.stringify({dashboard:mode,viewport:width,stableLanding:true,authorizedLinksOnly:true,geometry}));
      }
    }
    await pg.query("update public.platform_staff set capabilities=array['platform.providers'] where user_id=$1", [user]);
    await page.goto(`${base}/organizations/${org}/administration/providers/twilio/configure?account=${id}`);
    await expect(page.getByRole('button', {name:'Reveal',exact:true})).toBeVisible();
    await pg.query("update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", [user]);
    await page.getByRole('button', { name: 'Reveal', exact: true }).click();
    await expect(page.getByText('The credential could not be revealed. Check your access and try again.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Stored credential, hidden' })).toHaveValue('••••••••••••');
    const events = (await pg.query("select count(*)::int as n from public.events where action='provider.credential_revealed' and entity_id=$1", [id])).rows[0].n;
    if (events !== 6) throw Error('Unexpected audit count: ' + events);
    if (errors.length) throw Error('Browser errors: ' + errors.join('; '));
    console.log(JSON.stringify({ escape: true, revokedPermission: true, auditEvents: events, browserErrors: errors.length }));
  } finally {
    if (browser) await browser.close();
    await pg.query('delete from public.events where entity_id=any($1::uuid[])', [[id,...extraAccounts]]);
    if(extraAccounts.length) await pg.query('delete from public.platform_provider_accounts where id=any($1::uuid[])',[extraAccounts]);
    if(extraSecrets.length) await pg.query('delete from vault.secrets where id=any($1::uuid[])',[extraSecrets]);
    await pg.query('delete from public.platform_provider_accounts where id=$1', [id]);
    if (secret) await pg.query('delete from vault.secrets where id=$1', [secret]);
    if (user) {
      await pg.query('delete from public.memberships where user_id=$1', [user]);
      await pg.query('delete from public.platform_staff where user_id=$1', [user]);
      await pg.query('delete from public.roles where id=$1', [role]);
      await pg.query('delete from public.organizations where id=$1', [target]);
      const removed = await admin.auth.admin.deleteUser(user); if (removed.error) throw removed.error;
    }
    await releasePlatformProviderTables(pg);
    await pg.end();
  }
});
