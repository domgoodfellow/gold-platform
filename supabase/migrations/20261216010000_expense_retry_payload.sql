-- An idempotent retry must repeat the same command, not silently return a different draft's result.
alter table public.expenses add column request_fingerprint text
  check(request_fingerprint is null or length(request_fingerprint)=64);
do $$
declare v_before text; v_after text;
begin
  select pg_get_functiondef('public.record_expense(uuid,uuid,jsonb,uuid,text,boolean)'::regprocedure) into v_before;
  v_after := replace(v_before,
    'v_existing public.expenses;',
    'v_existing public.expenses; v_fingerprint text := encode(sha256(convert_to(jsonb_build_object(''entry'',p_entry,''mode'',p_mode,''original_id'',p_original_id)::text,''UTF8'')),''hex'');');
  if v_after=v_before then raise exception 'Expected expense request declaration was not found.'; end if;
  v_before := v_after;
  v_after := replace(v_before,'if found then return v_existing.id; end if;',
    'if found then
      if v_existing.request_fingerprint is distinct from v_fingerprint then
        raise exception ''This request was already recorded. Reload Expenses and inspect the saved record before submitting changed fields.'' using errcode=''22023'';
      end if;
      return v_existing.id;
    end if;');
  if v_after=v_before then raise exception 'Expected expense retry guard was not found.'; end if;
  v_before := v_after;
  v_after := replace(v_before,'created_by,request_id)', 'created_by,request_id,request_fingerprint)');
  if v_after=v_before then raise exception 'Expected expense insert columns were not found.'; end if;
  v_before := v_after;
  v_after := replace(v_before,'auth.uid(),p_request_id);','auth.uid(),p_request_id,v_fingerprint);');
  if v_after=v_before then raise exception 'Expected expense posting values were not found.'; end if;
  v_before := v_after;
  v_after := replace(v_before,'else gen_random_uuid() end);','else gen_random_uuid() end,case when p_mode=''reverse'' then v_fingerprint else null end);');
  if v_after=v_before then raise exception 'Expected expense reversal values were not found.'; end if;
  execute v_after;
end $$;
