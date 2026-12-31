-- RESTRO PRO - migration 0035: Accounts -> Product Sale Summary. Safe to run twice.
-- Totals per menu product for a date range. Grouped by product, so lines whose numbers were edited
-- in the POS still add up under the one product. Cancelled orders are left out.
create or replace function public.product_sales_summary(
  p_restaurant_id uuid,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (product_id uuid, name text, name_ur text, quantity numeric, amount numeric)
language sql stable
set search_path = public
as $$
  select si.product_id,
         coalesce(max(p.name), max(si.name))::text,
         max(p.name_ur)::text,
         sum(si.quantity)::numeric,
         round(sum(si.quantity * si.unit_price)::numeric, 2)
    from sales s
    join sale_items si on si.sale_id = s.id
    left join products p on p.id = si.product_id
   where s.restaurant_id = p_restaurant_id
     and s.status::text <> 'cancelled'
     and (p_from is null or s.created_at >= p_from)
     and (p_to is null or s.created_at <= p_to)
   group by si.product_id, case when si.product_id is null then si.name end
   order by 5 desc, 2;
$$;

revoke all on function public.product_sales_summary(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.product_sales_summary(uuid, timestamptz, timestamptz) to service_role;

notify pgrst, 'reload schema';
