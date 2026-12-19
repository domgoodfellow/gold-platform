-- xAI (Grok) joins Anthropic, OpenAI and Google as a provider GildOps can answer through.
--
-- xAI's API speaks chat completions, so its runtime is `app.providers.openai_dialect` pointed at
-- xAI's endpoint (`app.providers.xai.answering`), and its key is checked by listing models
-- (`app.providers.xai.accounts`). `implementation_state = 'available'` is the claim
-- `record_ai_runtime_assignment` checks before accepting an assignment, and it is true here
-- because that adapter exists (`app.ai.adapters`). Nothing live has answered through it from this
-- repository: a key is added and verified in Administration → AI answering.

insert into public.platform_providers (key, label)
values ('xai', 'xAI')
on conflict (key) do nothing;

insert into public.platform_provider_services
  (provider_key, key, label, description, family, kind, implementation_state, vendor_status, auth_mode, display_order, metadata)
values
  ('xai', 'chat_completions', 'Chat Completions API',
   'Grok models — text and tool use through the chat completions dialect (apps/api/app/providers/xai).',
   'AI Runtime', 'runtime', 'available', 'generally_available', 'api_key', 10, '{}')
on conflict do nothing;

insert into public.platform_provider_service_features (provider_service_id, feature_id, relationship)
select ps.id, f.id, 'supports'
  from (values
    ('xai', 'chat_completions', 'agents', 'intelligence', 'ask_gold'),
    ('xai', 'chat_completions', 'agents', 'tools',        'agent_tools')
  ) as v (provider_key, service_key, product_key, module_key, feature_key)
  join public.platform_provider_services ps on ps.provider_key = v.provider_key and ps.key = v.service_key
  join public.platform_catalog_modules m on m.key = v.module_key
  join public.platform_catalog_products p on p.id = m.product_id and p.key = v.product_key
  join public.platform_catalog_features f on f.module_id = m.id and f.key = v.feature_key
on conflict do nothing;
