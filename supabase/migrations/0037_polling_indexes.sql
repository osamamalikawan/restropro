-- RESTRO PRO - migration 0037 (optional, recommended): indexes for the queries the kitchen screens repeat.
-- Safe to run twice. CHECK FIRST which of these you already have (under any name) and skip those:
--   select tablename, indexdef from pg_indexes where schemaname = 'public' and tablename in ('sales','sale_items','sale_payments');
-- On a test copy with 3,000 orders per restaurant and none of them, the order feed went from 35-68 ms to 5-7 ms.
-- Building them blocks writes to the table for a moment: run outside busy hours.
create index if not exists sales_restaurant_created_idx on public.sales (restaurant_id, created_at desc, id desc);
create index if not exists sale_items_sale_idx on public.sale_items (sale_id);
create index if not exists sale_payments_sale_idx on public.sale_payments (sale_id);
-- The kitchen view reads open orders and just-completed orders; without these it walks the whole history.
create index if not exists sales_kitchen_open_idx on public.sales (restaurant_id, created_at desc, id desc) where kitchen_status is distinct from 'Completed';
create index if not exists sales_kitchen_done_idx on public.sales (restaurant_id, kitchen_status_at desc) where kitchen_status = 'Completed';
