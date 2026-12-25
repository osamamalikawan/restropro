-- RESTRO PRO - migration 0034: restaurant logo printed on invoices (Settings -> Receipt templates). Safe to run twice.
alter table restaurant_settings
  add column if not exists receipt_logo text;
