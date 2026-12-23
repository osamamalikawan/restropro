-- RESTRO PRO - migration 0031: PRA (Punjab Revenue Authority) e-IMS invoicing. Safe to run twice.
-- Settings: on/off switch, sandbox/production, default PCT code, and the POS ID + token of the main (web) till.
-- Every desktop till (devices) has its own POS ID + token. Sales remember what PRA answered.

alter table public.restaurant_settings
  add column if not exists pra_enabled boolean not null default false,
  add column if not exists pra_environment text not null default 'sandbox',
  add column if not exists pra_pct_code text not null default '98012000',
  add column if not exists pra_pos_id text,
  add column if not exists pra_access_token text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'restaurant_settings_pra_environment_check') then
    alter table public.restaurant_settings
      add constraint restaurant_settings_pra_environment_check check (pra_environment in ('sandbox', 'production'));
  end if;
end $$;

alter table public.devices
  add column if not exists pra_pos_id text,
  add column if not exists pra_access_token text;

alter table public.sales
  add column if not exists pra_invoice_no text,
  add column if not exists pra_status text,          -- pending | sending | sent | failed
  add column if not exists pra_error text,
  add column if not exists pra_environment text,     -- sandbox | production (what the number came from)
  add column if not exists pra_pos_id text,
  add column if not exists pra_usin text,
  add column if not exists pra_payload jsonb,
  add column if not exists pra_attempted_at timestamptz,
  add column if not exists pra_posted_at timestamptz;

-- an invoice number can only ever be stored once per POS ID + USIN
create unique index if not exists sales_pra_usin_unique
  on public.sales (pra_environment, pra_pos_id, pra_usin) where pra_invoice_no is not null;
create index if not exists sales_pra_open_idx
  on public.sales (restaurant_id, created_at) where pra_status in ('pending', 'sending', 'failed');

notify pgrst, 'reload schema';
