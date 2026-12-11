-- Personal navigation layout and the first-run personal setup.
--
-- * account_appearance_preferences gains a nullable navigation_layout: the account's own default
--   sidebar arrangement. Null means the application default. Existing rows are unchanged, and no
--   row is created for anybody.
-- * account_profiles gains personal_setup: whether the short first-run personal setup is due,
--   completed or skipped. Every existing profile keeps null (never offered), so an account that
--   predates this change is never sent through it. Only after the column exists does it take the
--   default 'due', so the profile `app.initialize_account_profile` creates for a new account is the
--   one explicit signal that the setup is due. Absence of an appearance row means nothing here.

alter table public.account_appearance_preferences
  add column navigation_layout text check (navigation_layout is null or navigation_layout in ('contextual', 'unified'));

comment on column public.account_appearance_preferences.navigation_layout is
  'The account''s default sidebar arrangement across every organization. Null: the application default (contextual). A browser may override it for this account only; that override is never stored here.';

comment on table public.account_appearance_preferences is
  'Private account appearance and navigation defaults. Absence preserves legacy defaults; resetting appearance clears its own columns and deletes the row only when no navigation default remains. Never organization branding or public website design.';

alter table public.account_profiles
  add column personal_setup text check (personal_setup is null or personal_setup in ('due', 'completed', 'skipped')),
  add column personal_setup_at timestamptz;

-- Set after the column exists, so existing profiles stay null and only new accounts start as due.
alter table public.account_profiles alter column personal_setup set default 'due';

comment on column public.account_profiles.personal_setup is
  'First-run personal setup: due (offered on the next eligible signed-in visit), completed or skipped. Null: never offered (the account predates it). Owned by the account; it grants nothing.';
comment on column public.account_profiles.personal_setup_at is
  'When personal_setup last became completed or skipped.';

notify pgrst, 'reload schema';
