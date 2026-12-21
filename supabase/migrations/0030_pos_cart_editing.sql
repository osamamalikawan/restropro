-- RESTRO PRO - migration 0030: POS cart editing switches (Settings -> POS controls). Safe to run twice.
alter table public.restaurant_settings
  add column if not exists pos_price_editable boolean not null default false,
  add column if not exists pos_qty_editable boolean not null default true;

notify pgrst, 'reload schema';
