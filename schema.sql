-- ============================================================
--  FlowLedger — Initial Supabase Schema
--  Use only when creating a fresh database.
--  For existing databases, use migration.sql instead.
-- ============================================================

create extension if not exists "pgcrypto";

-- ── customers ────────────────────────────────────────────────
create table if not exists customers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  is_recurring  boolean not null default true,
  country       text,
  notes         text,
  created_at    timestamptz not null default now()
);

-- ── product_variants ─────────────────────────────────────────
create table if not exists product_variants (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique,
  cost_per_unit  numeric(10,2) not null default 0,
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  created_at     timestamptz not null default now()
);

insert into product_variants (name, cost_per_unit, stock_quantity) values
  ('pink',   0, 0),
  ('blue',   0, 0),
  ('purple', 0, 0)
on conflict (name) do nothing;

-- ── transactions ─────────────────────────────────────────────
create table if not exists transactions (
  id              uuid primary key default gen_random_uuid(),
  date            text not null,
  time            text,
  customer_id     uuid references customers(id) on delete set null,
  customer_name   text not null,
  is_one_time     boolean not null default false,
  amount          numeric(12,2) not null,
  input_currency  text not null default 'CAD',
  amount_usd      numeric(12,2) not null,
  exchange_rate   numeric(12,6) not null default 1,
  shipping        numeric(10,2) not null default 0,
  note            text,
  created_at      timestamptz not null default now()
);

-- ── transaction_items ─────────────────────────────────────────
create table if not exists transaction_items (
  id               uuid primary key default gen_random_uuid(),
  transaction_id   uuid not null references transactions(id) on delete cascade,
  variant_id       uuid references product_variants(id) on delete set null,
  variant_name     text not null,
  quantity         integer not null check (quantity > 0),
  cost_per_unit    numeric(10,2) not null default 0
);

-- ── inventory_movements ──────────────────────────────────────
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

-- ── Indexes ──────────────────────────────────────────────────
create index if not exists idx_transactions_date on transactions(date);
create index if not exists idx_transactions_customer_id on transactions(customer_id);
create index if not exists idx_transaction_items_tx_id on transaction_items(transaction_id);
create index if not exists idx_inventory_movements_variant_id on inventory_movements(variant_id);
create index if not exists idx_inventory_movements_created_at on inventory_movements(created_at desc);

-- ── Row Level Security ───────────────────────────────────────
-- For now: allow all (single-user personal app).
-- To add auth later, replace these with user_id based policies.

alter table customers enable row level security;
alter table product_variants enable row level security;
alter table transactions enable row level security;
alter table transaction_items enable row level security;
alter table inventory_movements enable row level security;

create policy "allow_all_customers" on customers for all using (true) with check (true);
create policy "allow_all_variants" on product_variants for all using (true) with check (true);
create policy "allow_all_transactions" on transactions for all using (true) with check (true);
create policy "allow_all_transaction_items" on transaction_items for all using (true) with check (true);
create policy "allow_all_inventory_movements" on inventory_movements for all using (true) with check (true);
