// ============================================================
//  FlowLedger — Core Types
// ============================================================

export type Currency = 'USD' | 'CAD' | 'CNY' | 'GBP' | 'EUR' | 'AUD' | 'JPY'

export const CURRENCIES: Currency[] = ['USD', 'CAD', 'CNY', 'GBP', 'EUR', 'AUD', 'JPY']

export const CURRENCY_SYMBOLS: Record<Currency, string> = {
  USD: '$', CAD: 'C$', CNY: '¥', GBP: '£', EUR: '€', AUD: 'A$', JPY: '¥',
}

// ── Database row types (match Supabase tables exactly) ──────

export interface Customer {
  id: string
  name: string
  is_recurring: boolean
  country?: string
  notes?: string
  created_at: string
}

export interface ProductVariant {
  id: string
  name: string                      // e.g. "pink", "blue", "purple"
  cost_per_unit: number             // in base_currency (USD) - deprecated, use base_cost_per_unit
  base_cost_per_unit?: number       // base cost without shipping (USD)
  domestic_shipping?: number        // domestic shipping cost per unit (USD)
  international_shipping?: number   // international shipping cost per unit (USD)
  stock_quantity: number
  created_at: string
}

export type InventoryMovementReason = 'purchase' | 'sale' | 'sale_deleted' | 'adjustment'

export interface InventoryMovement {
  id: string
  variant_id: string
  variant_name: string
  quantity_delta: number
  reason: InventoryMovementReason
  transaction_id?: string
  note?: string
  created_at: string
}

export interface Transaction {
  id: string
  date: string           // YYYY-MM-DD or '?' for unknown
  time?: string          // HH:MM optional
  customer_id?: string   // null if one-time
  customer_name: string  // always stored for display
  is_one_time: boolean
  amount: number         // in input_currency
  input_currency: Currency
  amount_usd: number     // converted to USD at time of entry
  exchange_rate: number  // rate used
  shipping: number       // in USD
  note?: string
  created_at: string
}

export interface TransactionItem {
  id: string
  transaction_id: string
  variant_id: string
  variant_name: string   // denormalized for display
  quantity: number
  cost_per_unit: number  // snapshot at time of sale
}

// ── Joined types for UI ─────────────────────────────────────

export interface TransactionWithItems extends Transaction {
  items: TransactionItem[]
  customer?: Customer
}

// ── Form state ──────────────────────────────────────────────

export interface ItemFormRow {
  variant_id: string
  variant_name: string
  quantity: number
}

export interface SaleFormState {
  date: string
  time: string
  customer_mode: 'select' | 'new'
  customer_id: string
  customer_name: string         // for 'new' mode
  is_one_time: boolean
  amount: string
  currency: Currency
  shipping: string
  items: ItemFormRow[]
  note: string
}
