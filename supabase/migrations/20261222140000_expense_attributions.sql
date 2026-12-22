-- Finance Slice 1A: operational attribution of organization expenses.
--
-- An attribution says which operational record an expense was incurred for: a contact, a Work item,
-- a Work type or a marketing campaign. It is a reference, never a second financial record:
--
-- * It carries no amount. Organization totals are computed from expense postings alone and never
--   join this table, so an expense attributed to several records is still counted once.
-- * It names the expense's root posting, the identity a correction keeps, so a correction or
--   reclassification does not lose or duplicate its attributions.
-- * Each target is a typed, same-organization foreign key (the `document_links` and
--   `support_case_links` pattern, ADR-043). No `(entity_type, entity_id)` reference is accepted.
-- * Work costs (`work_item_costs`) stay owned by Work. Attributing an expense to a Work item does
--   not make it a Work cost, and no Work cost is copied here.
--
-- Changes go only through `attribute_expense` and `remove_expense_attribution`; each records an
-- event. Removing an attribution deletes the reference, so it no longer keeps its target, and the
-- event keeps the history.

create table public.expense_attributions (
  organization_id uuid not null references public.organizations(id),
  id uuid not null default gen_random_uuid(),
  expense_id uuid not null,
  contact_id uuid,
  work_item_id uuid,
  work_item_type_id uuid,
  marketing_campaign_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id),
  primary key(organization_id,id),
  foreign key(organization_id,expense_id) references public.expenses(organization_id,id),
  foreign key(organization_id,contact_id) references public.contacts(organization_id,id),
  foreign key(organization_id,work_item_id) references public.work_items(organization_id,id),
  foreign key(organization_id,work_item_type_id) references public.work_item_types(organization_id,id),
  foreign key(organization_id,marketing_campaign_id) references public.marketing_campaigns(organization_id,id),
  constraint expense_attributions_one_target check(num_nonnulls(contact_id,work_item_id,work_item_type_id,marketing_campaign_id)=1),
  constraint expense_attributions_unique unique nulls not distinct(organization_id,expense_id,contact_id,work_item_id,work_item_type_id,marketing_campaign_id)
);
comment on table public.expense_attributions is
  'Which operational record an expense was incurred for. A reference to the expense root posting with exactly one typed target; it carries no amount and is never summed into organization totals.';

-- Reverse lookups for future per-record reads ("expenses attributed to this Work item").
create index expense_attributions_contact on public.expense_attributions(organization_id,contact_id) where contact_id is not null;
create index expense_attributions_work_item on public.expense_attributions(organization_id,work_item_id) where work_item_id is not null;
create index expense_attributions_work_type on public.expense_attributions(organization_id,work_item_type_id) where work_item_type_id is not null;
create index expense_attributions_campaign on public.expense_attributions(organization_id,marketing_campaign_id) where marketing_campaign_id is not null;

alter table public.expense_attributions enable row level security;
alter table public.expense_attributions force row level security;
create policy expense_attributions_read on public.expense_attributions for select to authenticated
  using(app.expenses_allowed(organization_id));
revoke all on public.expense_attributions from public,anon,authenticated;
grant select on public.expense_attributions to authenticated;

-- One target from the command's `{kind,id}` input. Each kind names the permission that reads its
-- records, so a member can attribute an expense only to a record their role can open.
create function public.attribute_expense(p_organization_id uuid,p_expense_id uuid,p_kind text,p_target_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_root uuid; v_id uuid; v_exists boolean;
begin
  if not app.expenses_allowed(p_organization_id,true) then raise insufficient_privilege; end if;
  if p_kind is null or p_kind not in ('contact','work_item','work_type','campaign') or p_target_id is null then
    raise exception 'Choose a record to link.' using errcode='22023';
  end if;
  select root_id into v_root from public.expenses where organization_id=p_organization_id and id=p_expense_id;
  if v_root is null then raise exception 'Expense unavailable in this business.' using errcode='22023'; end if;
  if p_kind='contact' then
    if not app.has_capability(p_organization_id,'customer.read') then raise insufficient_privilege; end if;
    select exists(select 1 from public.contacts where organization_id=p_organization_id and id=p_target_id) into v_exists;
  elsif p_kind='work_item' then
    select exists(select 1 from public.work_items where organization_id=p_organization_id and id=p_target_id) into v_exists;
  elsif p_kind='work_type' then
    select exists(select 1 from public.work_item_types where organization_id=p_organization_id and id=p_target_id) into v_exists;
  else
    if not (app.has_capability(p_organization_id,'marketing.read') or app.has_capability(p_organization_id,'marketing.manage')) then raise insufficient_privilege; end if;
    select exists(select 1 from public.marketing_campaigns where organization_id=p_organization_id and id=p_target_id) into v_exists;
  end if;
  if not v_exists then raise exception 'That record is unavailable in this business.' using errcode='22023'; end if;
  -- Serializes concurrent links of the same pair; a repeat returns the existing link.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text||v_root::text||p_kind||p_target_id::text,0));
  select id into v_id from public.expense_attributions where organization_id=p_organization_id and expense_id=v_root
    and case p_kind when 'contact' then contact_id when 'work_item' then work_item_id when 'work_type' then work_item_type_id else marketing_campaign_id end = p_target_id;
  if v_id is not null then return v_id; end if;
  insert into public.expense_attributions(organization_id,expense_id,contact_id,work_item_id,work_item_type_id,marketing_campaign_id,created_by)
  values(p_organization_id,v_root,
    case when p_kind='contact' then p_target_id end, case when p_kind='work_item' then p_target_id end,
    case when p_kind='work_type' then p_target_id end, case when p_kind='campaign' then p_target_id end, auth.uid())
  returning id into v_id;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
    values(p_organization_id,auth.uid(),'expense',v_root,'expense.attributed',jsonb_build_object('attribution_id',v_id,'kind',p_kind,'target_id',p_target_id));
  return v_id;
end $$;

create function public.remove_expense_attribution(p_organization_id uuid,p_attribution_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v public.expense_attributions;
begin
  if not app.expenses_allowed(p_organization_id,true) then raise insufficient_privilege; end if;
  delete from public.expense_attributions where organization_id=p_organization_id and id=p_attribution_id returning * into v;
  if v.id is null then raise exception 'That link was already removed. Reload the expense.' using errcode='22023'; end if;
  insert into public.events(organization_id,actor_id,entity_type,entity_id,action,payload)
    values(p_organization_id,auth.uid(),'expense',v.expense_id,'expense.attribution_removed',jsonb_build_object('attribution_id',v.id,
      'kind',case when v.contact_id is not null then 'contact' when v.work_item_id is not null then 'work_item' when v.work_item_type_id is not null then 'work_type' else 'campaign' end,
      'target_id',coalesce(v.contact_id,v.work_item_id,v.work_item_type_id,v.marketing_campaign_id)));
end $$;

revoke all on function public.attribute_expense(uuid,uuid,text,uuid),public.remove_expense_attribution(uuid,uuid) from public,anon;
grant execute on function public.attribute_expense(uuid,uuid,text,uuid),public.remove_expense_attribution(uuid,uuid) to authenticated;

-- A contact an expense is attributed to is a contact with Finance records: it is kept, like one with invoices.
do $$
declare
  v_def text := pg_get_functiondef('app.contact_retained_records(uuid, uuid)'::regprocedure);
  v_old text := $o$           or exists (select 1 from public.subscriptions x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)$o$;
  v_new text := $n$           or exists (select 1 from public.subscriptions x where x.organization_id = p_organization_id and x.customer_id = p_contact_id)
           or exists (select 1 from public.expense_attributions x where x.organization_id = p_organization_id and x.contact_id = p_contact_id)$n$;
begin
  if position(v_old in v_def) = 0 then
    raise exception 'app.contact_retained_records changed; this migration is out of date';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- One reversal and one replacement per posting, keyed like every other tenant unique index
-- (organization first). A posting id is already unique, so this enforces exactly what the
-- original indexes did.
drop index public.expenses_one_reversal;
drop index public.expenses_one_replacement;
create unique index expenses_one_reversal on public.expenses(organization_id,correction_of) where correction_of is not null;
create unique index expenses_one_replacement on public.expenses(organization_id,replacement_of) where replacement_of is not null;
-- The two lookups by correction name the organization, so they use those indexes.
do $$
declare v_before text; v_after text;
begin
  select pg_get_functiondef('public.record_expense(uuid,uuid,jsonb,uuid,text,boolean)'::regprocedure) into v_before;
  v_after := replace(v_before, 'exists(select 1 from public.expenses where correction_of=p_original_id)',
    'exists(select 1 from public.expenses where organization_id=p_organization_id and correction_of=p_original_id)');
  if v_after=v_before then raise exception 'Expected expense correction lookup was not found.'; end if;
  execute v_after;
  select pg_get_functiondef('public.expense_collection(uuid,jsonb)'::regprocedure) into v_before;
  v_after := replace(v_before, 'exists(select 1 from public.expenses r where r.correction_of=e.id)',
    'exists(select 1 from public.expenses r where r.organization_id=e.organization_id and r.correction_of=e.id)');
  if v_after=v_before then raise exception 'Expected expense reversal lookup was not found.'; end if;
  execute v_after;
end $$;
