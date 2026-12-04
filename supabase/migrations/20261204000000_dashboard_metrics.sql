create or replace function public.dashboard_metrics(
  p_day_start timestamptz,
  p_month_start timestamptz,
  p_day_end timestamptz
)
returns table (
  today_total numeric,
  today_count bigint,
  month_total numeric,
  product_count bigint,
  stock_value numeric,
  low_stock_count bigint,
  low_stock jsonb,
  items_sold_today bigint,
  distinct_products_today bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with sales_metrics as (
    select
      coalesce(sum(s.total) filter (where s.created_at >= p_day_start), 0) as today_total,
      count(*) filter (where s.created_at >= p_day_start) as today_count,
      coalesce(sum(s.total), 0) as month_total
    from public.sales s
    where s.status <> 'cancelled'
      and s.created_at >= p_month_start and s.created_at < p_day_end
  ), stock_metrics as (
    select
      count(*) as product_count,
      coalesce(sum(p.price * p.stock), 0) as stock_value,
      count(*) filter (where p.stock <= p.min_stock) as low_stock_count
    from public.products p
  ), stock_list as (
    select coalesce(jsonb_agg(to_jsonb(p) order by p.stock, p.id), '[]'::jsonb) as low_stock
    from (
      select id, name, stock, min_stock
      from public.products
      where stock <= min_stock
      order by stock, id
      limit 8
    ) p
  ), item_metrics as (
    select
      coalesce(sum(i.quantity), 0)::bigint as items_sold_today,
      count(distinct i.product_id) as distinct_products_today
    from public.sale_items i
    join public.sales s on s.id = i.sale_id
    where s.status <> 'cancelled'
      and s.created_at >= p_day_start and s.created_at < p_day_end
  )
  select sales_metrics.*, stock_metrics.*, stock_list.*, item_metrics.*
  from sales_metrics cross join stock_metrics cross join stock_list cross join item_metrics;
$$;

revoke all on function public.dashboard_metrics(timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.dashboard_metrics(timestamptz, timestamptz, timestamptz) to authenticated;
