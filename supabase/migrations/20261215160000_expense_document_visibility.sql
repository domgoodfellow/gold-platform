-- Expenses are shared financial records. An Agent-private attachment cannot become their reference.
do $$
declare v_before text; v_after text;
begin
  select pg_get_functiondef('public.record_expense(uuid,uuid,jsonb,uuid,text,boolean)'::regprocedure) into v_before;
  v_after := replace(v_before, 'and id=(v_entry->>''document_id'')::uuid)', 'and id=(v_entry->>''document_id'')::uuid and agent_user_id is null)');
  if v_after=v_before then raise exception 'Expected expense document guard was not found.'; end if;
  execute v_after;
end $$;
-- Reuse Library's existing documents_org_id_unique constraint, rather than another identical index.
drop index public.documents_expense_org_id;
alter table public.expenses force row level security;
alter table public.expense_categories force row level security;
