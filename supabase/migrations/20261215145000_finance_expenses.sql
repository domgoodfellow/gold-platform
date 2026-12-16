-- Organization-owned manual expenses. Existing incurred Work/provider facts are never copied.
do $$
declare v_def text; v_before text[]; v_after text[];
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint
    where conrelid='public.roles'::regclass and conname='roles_capabilities_known';
  select array_agg(distinct m[1]) into v_before from regexp_matches(v_def, '''([^'']+)''::text', 'g') m;
  v_after := v_before || array['financial_record.read','financial_record.manage'];
  alter table public.roles drop constraint roles_capabilities_known;
  execute format('alter table public.roles add constraint roles_capabilities_known check(capabilities <@ array[%s]::text[])',
    (select string_agg(quote_literal(c), ',') from unnest(v_after) c));
  alter table public.roles disable trigger roles_capabilities_update_guard;
  update public.roles set capabilities=capabilities || array['financial_record.read','financial_record.manage'] where capabilities @> v_before;
  alter table public.roles enable trigger roles_capabilities_update_guard;
end $$;

insert into public.platform_catalog_modules(product_id,key,label,description,display_order)
select id,'financial_foundations','Financial foundations','',7 from public.platform_catalog_products where key='finance'
on conflict(product_id,key) do nothing;
insert into public.platform_catalog_features(module_id,key,label,description,implementation_state,packaging_default,sale_status,display_order)
select m.id,'expenses','Expenses','Record and classify organization expenses.','available','included','active',1
from public.platform_catalog_modules m join public.platform_catalog_products p on p.id=m.product_id
where p.key='finance' and m.key='financial_foundations' on conflict(module_id,key) do nothing;
insert into public.platform_catalog_runtime_mappings(feature_id,mapping_kind,mapping_value,note)
select f.id,'module_key','billing','Manual organization expenses; independent of invoicing features.'
from public.platform_catalog_features f where f.key='expenses';

create function app.expenses_allowed(p_org uuid,p_manage boolean default false) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and p_org in (select app.current_tenant_ids())
    and app.has_capability(p_org,'financial_record.read')
    and (not p_manage or app.has_capability(p_org,'financial_record.manage'))
    and exists(select 1 from public.usable_modules(p_org) m where m='billing')
    and exists(select 1 from public.platform_catalog_features f where f.key='expenses' and f.implementation_state='available'
      and not exists(select 1 from public.organization_feature_activation_overrides o where o.organization_id=p_org and o.feature_id=f.id)
      and (not exists(select 1 from public.organization_plan_assignments a where a.organization_id=p_org and a.period_start<=current_date and a.period_end>current_date)
        or exists(select 1 from public.organization_effective_entitlements(p_org) e where e.feature_id=f.id)))
$$;
revoke all on function app.expenses_allowed(uuid,boolean) from public,anon;
grant execute on function app.expenses_allowed(uuid,boolean) to authenticated;

create table public.expense_categories (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id),
  name text not null check(length(btrim(name)) between 1 and 100), starter_key text,
  archived_at timestamptz, created_at timestamptz not null default now(), created_by uuid not null references auth.users(id),
  unique(organization_id,id), unique(organization_id,starter_key)
);
create unique index expense_categories_name on public.expense_categories(organization_id,lower(btrim(name))) where archived_at is null;
create table public.expenses (
  id uuid primary key, organization_id uuid not null references public.organizations(id),
  root_id uuid not null, correction_of uuid, replacement_of uuid,
  supplier text not null check(length(btrim(supplier)) between 1 and 200),
  description text not null check(length(btrim(description)) between 1 and 500),
  amount_minor bigint not null check(amount_minor>0 and amount_minor<=9007199254740991),
  currency text not null check(currency ~ '^[A-Z]{3}$'), incurred_on date not null,
  classification text not null check(classification in ('cogs','opex','capex','other','unclassified')),
  category_id uuid not null, category_name text not null,
  source_reference text check(length(source_reference)<=500), document_id uuid,
  notes text not null default '' check(length(notes)<=4000), reason text not null default '' check(length(reason)<=1000),
  created_at timestamptz not null default now(), created_by uuid not null references auth.users(id),
  request_id uuid not null, unique(organization_id,id), unique(organization_id,request_id),
  foreign key(organization_id,category_id) references public.expense_categories(organization_id,id),
  foreign key(organization_id,root_id) references public.expenses(organization_id,id),
  foreign key(organization_id,correction_of) references public.expenses(organization_id,id),
  foreign key(organization_id,replacement_of) references public.expenses(organization_id,id),
  check(correction_of is null or replacement_of is null)
);
create unique index expenses_one_reversal on public.expenses(correction_of) where correction_of is not null;
create unique index expenses_one_replacement on public.expenses(replacement_of) where replacement_of is not null;
create index expenses_collection on public.expenses(organization_id,incurred_on desc,id);
create index expenses_history on public.expenses(organization_id,root_id,created_at,id);
alter table public.expense_categories enable row level security;
alter table public.expenses enable row level security;
create policy expense_categories_read on public.expense_categories for select to authenticated using(app.expenses_allowed(organization_id));
create policy expenses_read on public.expenses for select to authenticated using(app.expenses_allowed(organization_id));
revoke all on public.expense_categories,public.expenses from anon,authenticated;
grant select on public.expense_categories,public.expenses to authenticated;

create function app.expense_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Posted expenses are immutable. Record a linked correction.' using errcode='22023'; end $$;
revoke all on function app.expense_immutable() from public,anon,authenticated;
create trigger expense_immutable before update or delete on public.expenses for each row execute function app.expense_immutable();

create function public.seed_expense_categories(p_organization_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not app.expenses_allowed(p_organization_id,true) then raise insufficient_privilege; end if;
  insert into public.expense_categories(organization_id,starter_key,name,created_by)
  select p_organization_id,k,n,auth.uid() from (values
    ('materials','Materials and inventory'),('subcontractors','Subcontractors'),('labor','Direct labor'),
    ('provider','Provider and API usage'),('fulfillment','Delivery and fulfillment'),('software','Software subscriptions'),
    ('marketing','Marketing and advertising'),('salaries','Administrative salaries'),('hosting','Hosting and infrastructure'),
    ('rent','Rent and utilities'),('professional','Professional services'),('insurance','Insurance'),('office','Office expenses'),
    ('equipment','Equipment'),('interest','Interest and financing'),('other','Other'),('uncategorized','Uncategorized')) s(k,n)
  on conflict do nothing;
end $$;

create function public.manage_expense_category(p_organization_id uuid,p_name text,p_id uuid default null,p_archived boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_before jsonb;
begin
  if not app.expenses_allowed(p_organization_id,true) then raise insufficient_privilege; end if;
  if p_id is null then
    insert into public.expense_categories(organization_id,name,created_by) values(p_organization_id,btrim(p_name),auth.uid()) returning id into v_id;
  else
    select to_jsonb(c) into v_before from public.expense_categories c where organization_id=p_organization_id and id=p_id for update;
    if not found then raise exception 'Category unavailable.' using errcode='22023'; end if;
    update public.expense_categories set name=btrim(p_name),archived_at=case when p_archived then coalesce(archived_at,now()) else null end
      where organization_id=p_organization_id and id=p_id returning id into v_id;
  end if;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
    values(p_organization_id,auth.uid(),'expense_category',v_id,'expense_category.changed',jsonb_build_object('before',v_before,'name',btrim(p_name),'archived',p_archived));
  return v_id;
end $$;

create function public.record_expense(p_organization_id uuid,p_request_id uuid,p_entry jsonb,p_original_id uuid default null,p_mode text default 'record',p_confirmed boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid:=gen_random_uuid(); v_old public.expenses; v_category public.expense_categories; v_entry jsonb:=p_entry; v_reason text:=btrim(coalesce(p_entry->>'reason','')); v_existing public.expenses;
begin
  if not app.expenses_allowed(p_organization_id,true) then raise insufficient_privilege; end if;
  if p_confirmed is distinct from true or p_request_id is null then raise exception 'Review and confirm the expense.' using errcode='22023'; end if;
  if p_mode not in ('record','correct','reverse','reclassify') or (p_mode='record')<>(p_original_id is null) then raise exception 'Choose a valid expense operation.' using errcode='22023'; end if;
  -- Serializes retries even before the first row exists. Same request returns the original result.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||p_request_id::text,0));
  select * into v_existing from public.expenses where organization_id=p_organization_id and request_id=p_request_id;
  if found then return v_existing.id; end if;
  if p_original_id is not null then
    select * into v_old from public.expenses where organization_id=p_organization_id and id=p_original_id and correction_of is null for update;
    if not found or exists(select 1 from public.expenses where correction_of=p_original_id) then raise exception 'Expense is unavailable or already corrected. Reload its history.' using errcode='22023'; end if;
    if length(v_reason) not between 1 and 1000 then raise exception 'Enter a correction reason.' using errcode='22023'; end if;
    if p_mode='reclassify' then v_entry:=to_jsonb(v_old)||jsonb_build_object('classification',p_entry->>'classification','category_id',p_entry->>'category_id'); end if;
  end if;
  if p_mode<>'reverse' then
    select * into v_category from public.expense_categories where organization_id=p_organization_id and id=(v_entry->>'category_id')::uuid for share;
    if not found or (v_category.archived_at is not null and (p_original_id is null or v_old.category_id<>v_category.id)) then raise exception 'Choose an active category in this business.' using errcode='22023'; end if;
    if nullif(v_entry->>'document_id','') is not null and not exists(select 1 from public.documents where organization_id=p_organization_id and id=(v_entry->>'document_id')::uuid) then raise exception 'Document unavailable in this business.' using errcode='22023'; end if;
  end if;
  if p_original_id is not null then
    insert into public.expenses(id,organization_id,root_id,correction_of,supplier,description,amount_minor,currency,incurred_on,classification,category_id,category_name,source_reference,document_id,notes,reason,created_by,request_id)
    values(case when p_mode='reverse' then v_id else gen_random_uuid() end,p_organization_id,v_old.root_id,v_old.id,v_old.supplier,v_old.description,v_old.amount_minor,v_old.currency,v_old.incurred_on,v_old.classification,v_old.category_id,v_old.category_name,v_old.source_reference,v_old.document_id,v_old.notes,v_reason,auth.uid(),case when p_mode='reverse' then p_request_id else gen_random_uuid() end);
  end if;
  if p_mode<>'reverse' then
    insert into public.expenses(id,organization_id,root_id,replacement_of,supplier,description,amount_minor,currency,incurred_on,classification,category_id,category_name,source_reference,document_id,notes,reason,created_by,request_id)
    values(v_id,p_organization_id,coalesce(v_old.root_id,v_id),v_old.id,btrim(v_entry->>'supplier'),btrim(v_entry->>'description'),(v_entry->>'amount_minor')::bigint,v_entry->>'currency',(v_entry->>'incurred_on')::date,v_entry->>'classification',v_category.id,v_category.name,nullif(btrim(v_entry->>'source_reference'),''),nullif(v_entry->>'document_id','')::uuid,coalesce(v_entry->>'notes',''),v_reason,auth.uid(),p_request_id);
  end if;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
    values(p_organization_id,auth.uid(),'expense',v_id,'expense.'||p_mode,jsonb_build_object('original_id',p_original_id,'reason',v_reason));
  return v_id;
end $$;

-- One filtered set feeds exact counts, complete classification totals and the page.
create function public.expense_collection(p_organization_id uuid,p_filter jsonb default '{}') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v_result jsonb;
begin
  if not app.expenses_allowed(p_organization_id) then raise insufficient_privilege; end if;
  with filtered as (
    select e.*,exists(select 1 from public.expenses r where r.correction_of=e.id) as reversed
    from public.expenses e where e.organization_id=p_organization_id
      and (coalesce(p_filter->>'q','')='' or position(lower(p_filter->>'q') in lower(e.description||' '||e.supplier))>0)
      and (coalesce(p_filter->>'classification','')='' or e.classification=p_filter->>'classification')
      and (coalesce(p_filter->>'category','')='' or e.category_id::text=p_filter->>'category')
      and (coalesce(p_filter->>'currency','')='' or e.currency=p_filter->>'currency')
      and (coalesce(p_filter->>'from','')='' or e.incurred_on>=(p_filter->>'from')::date)
      and (coalesce(p_filter->>'to','')='' or e.incurred_on<=(p_filter->>'to')::date)
  ), totals as (
    select currency,classification,sum(case when correction_of is null then amount_minor else -amount_minor end)::text amount_minor
    from filtered group by currency,classification
  ), numbered as (
    select *,row_number() over(order by
      case when p_filter->>'sort'='oldest' then incurred_on end asc,
      case when p_filter->>'sort'='amount' then amount_minor end desc,
      case when p_filter->>'sort'='description' then lower(description) end asc,
      case when coalesce(p_filter->>'sort','newest')='newest' then incurred_on end desc,
      created_at desc,id) as position from filtered where correction_of is null
  ), counted as(select count(*) total from numbered), paged as (
    select n.* from numbered n cross join counted c
    where position>least(greatest(coalesce((p_filter->>'page')::integer,1),1),greatest(1,ceil(c.total/25.0)::integer))*25-25
      and position<=least(greatest(coalesce((p_filter->>'page')::integer,1),1),greatest(1,ceil(c.total/25.0)::integer))*25
  ) select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(p) order by position) from paged p),'[]'::jsonb),
    'total',(select total from counted),'totals',coalesce((select jsonb_agg(to_jsonb(t) order by currency,classification) from totals t),'[]'::jsonb)) into v_result;
  return v_result;
end $$;

revoke all on function public.seed_expense_categories(uuid),public.manage_expense_category(uuid,text,uuid,boolean),public.record_expense(uuid,uuid,jsonb,uuid,text,boolean),public.expense_collection(uuid,jsonb) from public,anon;
grant execute on function public.seed_expense_categories(uuid),public.manage_expense_category(uuid,text,uuid,boolean),public.record_expense(uuid,uuid,jsonb,uuid,text,boolean),public.expense_collection(uuid,jsonb) to authenticated;
