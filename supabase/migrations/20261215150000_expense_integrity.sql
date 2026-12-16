-- Match the canonical availability resolver: only a current base plan displaces legacy access.
create or replace function app.expenses_allowed(p_org uuid,p_manage boolean default false) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and p_org in (select app.current_tenant_ids())
    and app.has_capability(p_org,'financial_record.read')
    and (not p_manage or app.has_capability(p_org,'financial_record.manage'))
    and exists(select 1 from public.usable_modules(p_org) m where m='billing')
    and exists(select 1 from public.platform_catalog_features f where f.key='expenses' and f.implementation_state='available'
      and not exists(select 1 from public.organization_feature_activation_overrides o where o.organization_id=p_org and o.feature_id=f.id)
      and (not exists(select 1 from public.organization_plan_assignments a where a.organization_id=p_org and a.plan_kind='plan' and a.period_start<=current_date and a.period_end>current_date)
        or exists(select 1 from public.organization_effective_entitlements(p_org) e where e.feature_id=f.id)))
$$;
alter table public.expenses add constraint expenses_finite_date check(incurred_on between date '0100-01-01' and date '9999-12-31');
-- Retain document provenance; neither a caller nor later document relocation can cross the tenant boundary.
create unique index if not exists documents_expense_org_id on public.documents(organization_id,id);
alter table public.expenses add constraint expenses_document_same_org foreign key(organization_id,document_id) references public.documents(organization_id,id);
