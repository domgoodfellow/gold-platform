-- A published form has one public address: `/forms/{public key}`.
--
-- The readable address that named a form by its business's slug and its own slug
-- (`/forms/{business}/{form}`) is retired, and with it the only reader that resolved a form that
-- way. The key-based reader (`published_form_by_key`) and the business-hostname reader
-- (`published_hostname_form`) are untouched. No record is moved, copied or rewritten.

drop function public.published_form(text, text);
