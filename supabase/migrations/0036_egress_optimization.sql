-- RESTRO PRO - migration 0036: cheaper polling (less Supabase egress). Safe to run twice.
-- Adds one small table of change counters, the triggers that bump them, and read-only functions.
-- No existing table, column, policy or row is changed. The app keeps working (with the old, heavier
-- queries) until this has been run.
-- The functions are callable by the server's service_role key only: they take a restaurant id, so
-- anon / authenticated must never be able to call them.
-- Needs 0020 (kitchen_status_at). Run it outside busy hours: creating a trigger locks its table briefly.

-- ---- change counters --------------------------------------------------------------------------
-- One row per restaurant and scope ('sales', 'products'). "Has anything changed?" becomes one
-- primary-key lookup. epoch makes a recreated row impossible to mistake for the old one.
create table if not exists public.rp_versions (
  restaurant_id uuid not null,
  scope text not null,
  version bigint not null default 1,
  epoch text not null default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  primary key (restaurant_id, scope)
);
alter table public.rp_versions enable row level security;
revoke all on public.rp_versions from public, anon, authenticated;
grant select on public.rp_versions to service_role;

-- security definer: whoever changes a sale must be able to bump the counter without any grant on it
create or replace function public.rp_bump() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_rid uuid;
begin
  if tg_argv[1] = 'parent_sale' then -- sale_items / sale_payments: the restaurant is the sale's
    select restaurant_id into v_rid from sales where id = (v_row->>'sale_id')::uuid;
  else
    v_rid := (v_row->>'restaurant_id')::uuid;
  end if;
  if v_rid is not null then
    insert into rp_versions (restaurant_id, scope) values (v_rid, tg_argv[0])
    on conflict (restaurant_id, scope) do update set version = rp_versions.version + 1;
  end if;
  return null;
end $$;
revoke all on function public.rp_bump() from public, anon, authenticated;

-- Deferred constraint triggers run at COMMIT, so the counter row is always the last lock a
-- transaction takes (no deadlock between a checkout / edit and a kitchen status change).
-- "Unchanged" updates are skipped. to_jsonb() comparison also works for json columns.
do $$
declare t record;
begin
  for t in select * from (values
    ('sales',           'sales',    'own',         'insert or delete', 'to_jsonb(old) is distinct from to_jsonb(new)'),
    ('sale_items',      'sales',    'parent_sale', 'insert or delete', 'to_jsonb(old) is distinct from to_jsonb(new)'),
    ('sale_payments',   'sales',    'parent_sale', 'insert or delete', 'to_jsonb(old) is distinct from to_jsonb(new)'),
    -- a new customer or table shows nowhere until a sale points at it
    ('customers',       'sales',    'own',         'delete',           '(old.name, old.phone, old.address) is distinct from (new.name, new.phone, new.address)'),
    ('tables',          'sales',    'own',         'delete',           'old.number is distinct from new.number'),
    ('products',        'products', 'own',         'insert or delete', 'to_jsonb(old) is distinct from to_jsonb(new)'),
    ('menu_categories', 'products', 'own',         'insert or delete', 'to_jsonb(old) is distinct from to_jsonb(new)')
  ) as v(tbl, scope, owner, ops, changed)
  loop
    execute format('drop trigger if exists rp_version_row on public.%I', t.tbl);
    execute format('drop trigger if exists rp_version_upd on public.%I', t.tbl);
    execute format('create constraint trigger rp_version_row after %s on public.%I deferrable initially deferred for each row execute function public.rp_bump(%L, %L)', t.ops, t.tbl, t.scope, t.owner);
    execute format('create constraint trigger rp_version_upd after update on public.%I deferrable initially deferred for each row when (%s) execute function public.rp_bump(%L, %L)', t.tbl, t.changed, t.scope, t.owner);
  end loop;
end $$;

-- ---- order feed -------------------------------------------------------------------------------
-- The newest orders, sent back only when they differ from what the caller has (p_known).
--   p_view 'full'    : same shape as select=*,customers(name,phone,address),tables(number),sale_items(*),sale_payments(*)
--   p_view 'kitchen' : only what Ticket Rail / Active Orders show and print. Cancelled orders and
--                      orders completed more than 2 hours ago are left out BEFORE the limit (the board
--                      drops completed ones after 1 hour).
-- to_jsonb() is used so a column added or missing in a table never breaks the output.
create or replace function public.rp_sales_feed(p_restaurant_id uuid, p_limit int, p_view text default 'full', p_known text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 60), 1), 200);
  v_kitchen boolean := p_view = 'kitchen';
  v_cutoff timestamptz := now() - interval '2 hours';
  v_ids uuid[];
  v_rows jsonb;
  v_version text;
  c_sale constant text[] := array['id','order_no','display_id','order_note','item_notes','order_type','status','kitchen_status',
    'kitchen_status_at','delivery_charge','created_at','rider_employee_id','rider_settlement_id','area_id','table_id','subtotal',
    'tax','total','service_charge','fbr_fee','discount_amount','pra_invoice_no','pra_environment'];
  c_item constant text[] := array['product_id','name','unit_price','quantity'];
  c_pay  constant text[] := array['method','amount'];
begin
  select coalesce((select epoch || '.' || version from rp_versions where restaurant_id = p_restaurant_id and scope = 'sales'), '0')
    into v_version;
  -- completed orders also leave the kitchen view as time passes, with no write: re-check every 15 minutes
  v_version := v_version || case when v_kitchen then '.' || floor(extract(epoch from now()) / 900)::bigint else '' end;
  if p_known = v_version then
    return jsonb_build_object('version', v_version, 'unchanged', true);
  end if;

  -- ids of the page, plus one to know whether there is more
  if v_kitchen then
    -- two index-friendly halves: everything still open, and what was completed just now
    select array_agg(x.id order by x.created_at desc, x.id desc) into v_ids from (
      select u.id, u.created_at from (
        (select id, created_at from sales
          where restaurant_id = p_restaurant_id and kitchen_status is distinct from 'Completed' and status::text is distinct from 'cancelled'
          order by created_at desc, id desc limit v_limit + 1)
        union all
        (select id, created_at from sales
          where restaurant_id = p_restaurant_id and kitchen_status = 'Completed' and status::text is distinct from 'cancelled'
            and (kitchen_status_at >= v_cutoff or (kitchen_status_at is null and created_at >= v_cutoff))
          order by created_at desc, id desc limit v_limit + 1)
      ) u order by u.created_at desc, u.id desc limit v_limit + 1
    ) x;
  else
    select array_agg(x.id order by x.created_at desc, x.id desc) into v_ids from (
      select id, created_at from sales where restaurant_id = p_restaurant_id order by created_at desc, id desc limit v_limit + 1
    ) x;
  end if;

  select coalesce(jsonb_agg(
           (case when v_kitchen
                 then (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(s)) e where e.key = any(c_sale))
                 else to_jsonb(s) end)
           || jsonb_build_object(
                'customers', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address) from customers c where c.id = s.customer_id and c.restaurant_id = p_restaurant_id),
                'tables', (select jsonb_build_object('number', t.number) from tables t where t.id = s.table_id and t.restaurant_id = p_restaurant_id),
                'sale_items', coalesce((select jsonb_agg(
                    case when v_kitchen
                         then (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(i)) e where e.key = any(c_item))
                         else to_jsonb(i) end) from sale_items i where i.sale_id = s.id), '[]'::jsonb),
                'sale_payments', coalesce((select jsonb_agg(
                    case when v_kitchen
                         then (select jsonb_object_agg(e.key, e.value) from jsonb_each(to_jsonb(p)) e where e.key = any(c_pay))
                         else to_jsonb(p) end) from sale_payments p where p.sale_id = s.id), '[]'::jsonb))
           order by s.created_at desc, s.id desc), '[]'::jsonb)
    into v_rows
    from sales s
   where s.id = any(v_ids[1:v_limit]) and s.restaurant_id = p_restaurant_id;

  return jsonb_build_object('version', v_version, 'rows', v_rows, 'has_more', coalesce(cardinality(v_ids), 0) > v_limit);
end $$;

-- ---- menu -------------------------------------------------------------------------------------
create or replace function public.rp_products_version(p_restaurant_id uuid)
returns text language sql stable security invoker set search_path = public as $$
  select coalesce((select epoch || '.' || version from rp_versions where restaurant_id = p_restaurant_id and scope = 'products'), '0')
$$;

-- Dashboard "Low stock": same rule as the Inventory page, counted in the database.
create or replace function public.rp_low_stock_count(p_restaurant_id uuid)
returns integer language sql stable security invoker set search_path = public as $$
  select count(*)::int from inventory_items
   where restaurant_id = p_restaurant_id and deleted_at is null
     and coalesce(current_stock, 0) < coalesce(min_stock, 0)
$$;

-- Restaurant settings without the receipt logo (a base64 image of up to 200 KB).
create or replace function public.rp_settings_lean(p_restaurant_id uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  select to_jsonb(s) - 'receipt_logo' from restaurant_settings s where s.restaurant_id = p_restaurant_id limit 1
$$;

revoke all on function public.rp_sales_feed(uuid, int, text, text) from public, anon, authenticated;
revoke all on function public.rp_products_version(uuid) from public, anon, authenticated;
revoke all on function public.rp_low_stock_count(uuid) from public, anon, authenticated;
revoke all on function public.rp_settings_lean(uuid) from public, anon, authenticated;
grant execute on function public.rp_sales_feed(uuid, int, text, text) to service_role;
grant execute on function public.rp_products_version(uuid) to service_role;
grant execute on function public.rp_low_stock_count(uuid) to service_role;
grant execute on function public.rp_settings_lean(uuid) to service_role;

notify pgrst, 'reload schema';
