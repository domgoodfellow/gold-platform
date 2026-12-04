-- A binding's one live Twilio subaccount, scoped like every tenant-owned uniqueness.
--
-- `20261129000001` made a binding hold at most one live subaccount with an index led by
-- `binding_id`. A binding belongs to exactly one organization (the composite foreign key), so leading
-- with `organization_id` says the same thing and keeps the schema rule that every unique index on a
-- tenant-owned table starts with the tenant (`schema-conformance.test.ts`). The other index from that
-- migration, one owner per carrier subaccount identifier, stays global on purpose: a subaccount
-- recorded for two organizations is the defect it prevents, so it is a named exception there.

drop index public.organization_provider_resources_one_live_twilio_subaccount;

create unique index organization_provider_resources_one_live_twilio_subaccount
  on public.organization_provider_resources (organization_id, binding_id)
  where resource_type = 'twilio_subaccount' and status <> 'disabled';
