-- RESTRO PRO - migration 0033: PRA on/off per desktop till; FBR switched off (columns kept for old records). Safe to run twice.
alter table public.devices
  add column if not exists pra_enabled boolean,
  add column if not exists pra_environment text,
  add column if not exists pra_pct_code text;

update public.restaurant_settings set fbr_enabled = false, fbr_fee = 0 where fbr_enabled or coalesce(fbr_fee, 0) <> 0;

notify pgrst, 'reload schema';
