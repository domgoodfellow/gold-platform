-- Phase A: equality for legacy contact points uses the approved Canada (+1) dialing default.
-- This is not a second international validator: maintained numbering metadata in lib/phone.ts
-- validates new inputs before commands persist or dial them. No stored contact is rewritten.
create or replace function app.normalize_phone(p_value text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := btrim(coalesce(p_value, '')); d text;
begin
  if left(v, 1) = '+' then
    if substr(v, 2) !~ '^[0-9[:space:]().-]+$' then return null; end if;
    d := regexp_replace(substr(v, 2), '[^0-9]', '', 'g');
  elsif left(v, 2) = '00' then
    if substr(v, 3) !~ '^[0-9[:space:]().-]+$' then return null; end if;
    d := regexp_replace(substr(v, 3), '[^0-9]', '', 'g');
  else
    if v !~ '^[0-9[:space:]().-]+$' then return null; end if;
    d := regexp_replace(v, '[^0-9]', '', 'g');
    if d ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$' then d := '1' || d;
    elsif d !~ '^1[2-9][0-9]{2}[2-9][0-9]{6}$' then return null;
    end if;
  end if;
  return case when d ~ '^[1-9][0-9]{7,14}$' then '+' || d end;
end $$;
