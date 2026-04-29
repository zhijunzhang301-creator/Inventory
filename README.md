# FlowLedger

International sales ledger with multi-currency support, customer tracking,
color/variant inventory, and Supabase persistence.

---

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Set up Supabase (takes ~5 minutes)

**a) Create a project**
Go to [https://supabase.com](https://supabase.com) → New project (free tier is fine)

**b) Run the schema**
- Supabase Dashboard → SQL Editor → New query
- Paste the entire contents of `schema.sql`
- Click Run

Use `schema.sql` only for a fresh database. For an existing database, run the latest changes in `migration.sql`.

**c) Get your keys**
- Supabase Dashboard → Settings → API
- Copy: `Project URL` and `anon public` key

**d) Create `.env.local`**

```bash
cp .env.example .env.local
```

Edit `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

### 3. (Optional) Exchange rates

Get a free key at [https://app.exchangerate-api.com](https://app.exchangerate-api.com)
Free tier: 1,500 requests/month. Rates are cached for 1 hour so actual usage is minimal.

Add to `.env.local`:
```
NEXT_PUBLIC_EXCHANGE_API_KEY=your-key
```

Without this key, the app uses hardcoded approximate rates.

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

---

## Features

- **+ New sale** — structured input form
  - Date + time
  - Customer: select existing or create new (with one-time option)
  - Amount in any currency (USD, CAD, CNY, GBP, EUR, AUD, JPY) — auto-converted to USD
  - Shipping fee (USD)
  - Items: product + quantity, add/remove rows, create new products on the fly
  - Inventory is checked before saving and sold quantities are deducted automatically
  - Note field

- **History** — grouped by date, filter by date or currency, expand for details, delete

- **Stats** — total revenue, today, currency breakdown, color performance, top customers

- **Inventory** — create products, add purchased stock, and adjust stock counts

- **Settings** — manage products + cost per unit, manage saved customers

---

## Data model

```
customers
  id, name, is_recurring, country, notes

product_variants
  id, name, cost_per_unit, stock_quantity

transactions
  id, date, time, customer_id, customer_name, is_one_time
  amount, input_currency, amount_usd, exchange_rate, shipping, note

transaction_items
  id, transaction_id, variant_id, variant_name, quantity, cost_per_unit

inventory_movements
  id, variant_id, variant_name, quantity_delta, reason, transaction_id, note
```

---

## Deploy to Vercel

```bash
npx vercel
```

Add your env vars in the Vercel dashboard under Project → Settings → Environment Variables.

---

## Offline / demo mode

If Supabase is not configured, the app runs fully in memory — data resets on page refresh.
A warning banner will appear at the top.
