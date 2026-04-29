-- ============================================================
--  FlowLedger — Database Migration
--  Use this for existing databases when the app changes.
--
--  2026-04-29: Add inventory stock tracking.
--  2026-04-29: Add shipping cost tracking for cost calculation.
-- ============================================================

alter table product_variants
  add column if not exists stock_quantity integer not null default 0 check (stock_quantity >= 0);

-- Add shipping cost tracking (for inventory cost allocation)
alter table product_variants
  add column if not exists base_cost_per_unit numeric(10,2) not null default 0;

alter table product_variants
  add column if not exists domestic_shipping numeric(10,2) not null default 0;

alter table product_variants
  add column if not exists international_shipping numeric(10,2) not null default 0;

-- Migrate existing cost_per_unit to base_cost_per_unit if not already done
update product_variants
  set base_cost_per_unit = cost_per_unit
  where base_cost_per_unit = 0 and cost_per_unit > 0;

create table if not exists inventory_movements (
  id               uuid primary key default gen_random_uuid(),
  variant_id       uuid not null references product_variants(id) on delete cascade,
  variant_name     text not null,
  quantity_delta   integer not null,
  reason           text not null check (reason in ('purchase', 'sale', 'sale_deleted', 'adjustment')),
  transaction_id   uuid references transactions(id) on delete set null,
  note             text,
  created_at       timestamptz not null default now()
);

create index if not exists idx_inventory_movements_variant_id on inventory_movements(variant_id);
create index if not exists idx_inventory_movements_created_at on inventory_movements(created_at desc);

alter table inventory_movements enable row level security;

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'inventory_movements'
      and policyname = 'allow_all_inventory_movements'
  ) then
    create policy "allow_all_inventory_movements"
      on inventory_movements
      for all
      using (true)
      with check (true);
  end if;
end $$;
