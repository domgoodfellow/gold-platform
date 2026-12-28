-- `20261227110000` let an opportunity name the lead it came from and did not grant the new column, whose
-- table is granted column by column. The application sends the column with every new opportunity, so each
-- one was refused. The trigger that keeps an origin true (`app.origin_stays_true`) still checks it, and it
-- still cannot be changed afterwards.
grant insert (source_inquiry_id) on public.opportunities to authenticated;
