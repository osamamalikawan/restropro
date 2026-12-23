-- RESTRO PRO - migration 0032: separate kitchen slip for each item (Settings -> POS controls). Safe to run twice.
alter table public.restaurant_settings
  add column if not exists kitchen_slip_per_item boolean not null default false;

notify pgrst, 'reload schema';
