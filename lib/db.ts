import { supabase } from './supabase'
import { convertToUSD } from './exchange'
import type {
  Customer, ProductVariant, Transaction, TransactionItem,
  TransactionWithItems, SaleFormState, InventoryMovementReason,
} from '@/types'

// ── Customers ───────────────────────────────────────────────

export async function getCustomers(): Promise<Customer[]> {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .order('name')
  if (error) throw error
  return data ?? []
}

export async function createCustomer(name: string, country?: string): Promise<Customer> {
  const { data, error } = await supabase
    .from('customers')
    .insert({ name, is_recurring: true, country })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteCustomer(id: string): Promise<void> {
  const { error } = await supabase.from('customers').delete().eq('id', id)
  if (error) throw error
}

// ── Product Variants ─────────────────────────────────────────

export async function getVariants(): Promise<ProductVariant[]> {
  const { data, error } = await supabase
    .from('product_variants')
    .select('*')
    .order('name')
  if (error) throw error
  return data ?? []
}

export async function createVariant(
  name: string,
  costPerUnit: number = 0,
  stockQuantity: number = 0,
): Promise<ProductVariant> {
  const cleanStock = Math.max(0, Math.floor(stockQuantity))
  const { data, error } = await supabase
    .from('product_variants')
    .insert({
      name: name.toLowerCase().trim(),
      cost_per_unit: costPerUnit,
      stock_quantity: cleanStock,
    })
    .select()
    .single()
  if (error) throw error

  if (cleanStock > 0) {
    await supabase
      .from('inventory_movements')
      .insert({
        variant_id: data.id,
        variant_name: data.name,
        quantity_delta: cleanStock,
        reason: 'purchase',
        note: 'Initial stock',
      })
  }

  return data
}

export async function updateVariantCost(id: string, cost: number): Promise<void> {
  const { error } = await supabase
    .from('product_variants')
    .update({ cost_per_unit: cost })
    .eq('id', id)
  if (error) throw error
}

export async function adjustVariantStock(
  id: string,
  quantityDelta: number,
  reason: InventoryMovementReason = 'purchase',
  note?: string,
  transactionId?: string,
): Promise<ProductVariant> {
  const { data: variant, error: readErr } = await supabase
    .from('product_variants')
    .select('*')
    .eq('id', id)
    .single()
  if (readErr) throw readErr

  const nextStock = Number(variant.stock_quantity ?? 0) + quantityDelta
  if (nextStock < 0) {
    throw new Error(`${variant.name} only has ${variant.stock_quantity ?? 0} in stock`)
  }

  const { data: updated, error: updateErr } = await supabase
    .from('product_variants')
    .update({ stock_quantity: nextStock })
    .eq('id', id)
    .select()
    .single()
  if (updateErr) throw updateErr

  const { error: movementErr } = await supabase
    .from('inventory_movements')
    .insert({
      variant_id: id,
      variant_name: variant.name,
      quantity_delta: quantityDelta,
      reason,
      transaction_id: transactionId ?? null,
      note: note || null,
    })
  if (movementErr) throw movementErr

  return updated
}

export async function setVariantStock(id: string, quantity: number): Promise<ProductVariant> {
  const { data: variant, error: readErr } = await supabase
    .from('product_variants')
    .select('*')
    .eq('id', id)
    .single()
  if (readErr) throw readErr

  const nextStock = Math.max(0, Math.floor(quantity))
  const currentStock = Number(variant.stock_quantity ?? 0)

  const { data: updated, error: updateErr } = await supabase
    .from('product_variants')
    .update({ stock_quantity: nextStock })
    .eq('id', id)
    .select()
    .single()
  if (updateErr) throw updateErr

  const { error: movementErr } = await supabase
    .from('inventory_movements')
    .insert({
      variant_id: id,
      variant_name: variant.name,
      quantity_delta: nextStock - currentStock,
      reason: 'adjustment',
      note: 'Manual stock count',
    })
  if (movementErr) throw movementErr

  return updated
}

// ── Transactions ─────────────────────────────────────────────

export async function getTransactions(): Promise<TransactionWithItems[]> {
  const { data: txs, error: txErr } = await supabase
    .from('transactions')
    .select('*')
    .order('date', { ascending: false })
    .order('time', { ascending: false, nullsFirst: false })
  if (txErr) throw txErr

  const { data: items, error: itemErr } = await supabase
    .from('transaction_items')
    .select('*')
  if (itemErr) throw itemErr

  const itemsByTx = (items ?? []).reduce<Record<string, TransactionItem[]>>((acc, item) => {
    if (!acc[item.transaction_id]) acc[item.transaction_id] = []
    acc[item.transaction_id].push(item)
    return acc
  }, {})

  return (txs ?? []).map(tx => ({
    ...tx,
    items: itemsByTx[tx.id] ?? [],
  }))
}

export async function saveSale(form: SaleFormState): Promise<TransactionWithItems> {
  const { usd, rate } = await convertToUSD(Number(form.amount), form.currency)
  const shipping = Number(form.shipping) || 0
  const variantIds = Array.from(new Set(form.items.map(i => i.variant_id).filter(Boolean)))
  const { data: saleVariants, error: variantErr } = await supabase
    .from('product_variants')
    .select('*')
    .in('id', variantIds)
  if (variantErr) throw variantErr

  const variantsById = (saleVariants ?? []).reduce<Record<string, ProductVariant>>((acc, variant) => {
    acc[variant.id] = variant
    return acc
  }, {})

  const quantityByVariant = form.items.reduce<Record<string, number>>((acc, item) => {
    if (!item.variant_id) return acc
    acc[item.variant_id] = (acc[item.variant_id] ?? 0) + item.quantity
    return acc
  }, {})

  Object.entries(quantityByVariant).forEach(([variantId, quantity]) => {
    const variant = variantsById[variantId]
    if (!variant) throw new Error('Selected item no longer exists')
    if ((variant.stock_quantity ?? 0) < quantity) {
      throw new Error(`${variant.name} only has ${variant.stock_quantity ?? 0} in stock`)
    }
  })

  // Upsert customer if not one-time
  let customerId: string | undefined = undefined
  let createdCustomer: Customer | undefined = undefined
  if (form.customer_mode === 'select' && form.customer_id) {
    customerId = form.customer_id
  } else if (form.customer_mode === 'new' && !form.is_one_time) {
    const c = await createCustomer(form.customer_name)
    createdCustomer = c
    customerId = c.id
  }

  const { data: tx, error: txErr } = await supabase
    .from('transactions')
    .insert({
      date: form.date || '?',
      time: form.time || null,
      customer_id: customerId ?? null,
      customer_name: form.customer_mode === 'select'
        ? form.customer_name   // caller should set this
        : form.customer_name,
      is_one_time: form.customer_mode === 'new' && form.is_one_time,
      amount: Number(form.amount),
      input_currency: form.currency,
      amount_usd: usd,
      exchange_rate: rate,
      shipping,
      note: form.note || null,
    })
    .select()
    .single()
  if (txErr) throw txErr

  // Insert items
  const itemRows = form.items.map(i => ({
    transaction_id: tx.id,
    variant_id: i.variant_id,
    variant_name: i.variant_name,
    quantity: i.quantity,
    cost_per_unit: variantsById[i.variant_id]?.cost_per_unit ?? 0,
  }))

  const { data: savedItems, error: itemErr } = await supabase
    .from('transaction_items')
    .insert(itemRows)
    .select()
  if (itemErr) throw itemErr

  for (const [variantId, quantity] of Object.entries(quantityByVariant)) {
    await adjustVariantStock(variantId, -quantity, 'sale', `Sale to ${tx.customer_name}`, tx.id)
  }

  return { ...tx, items: savedItems ?? [], customer: createdCustomer }
}

export async function deleteTransaction(id: string): Promise<void> {
  const { data: items, error: itemErr } = await supabase
    .from('transaction_items')
    .select('*')
    .eq('transaction_id', id)
  if (itemErr) throw itemErr

  for (const item of items ?? []) {
    if (item.variant_id) {
      await adjustVariantStock(item.variant_id, item.quantity, 'sale_deleted', 'Sale deleted', id)
    }
  }

  // Items cascade delete via FK
  const { error } = await supabase.from('transactions').delete().eq('id', id)
  if (error) throw error
}

// ── Stats helpers ────────────────────────────────────────────

export async function getStats() {
  const txs = await getTransactions()
  const totalUSD = txs.reduce((s, t) => s + t.amount_usd, 0)
  const totalShipping = txs.reduce((s, t) => s + (t.shipping ?? 0), 0)

  // group by color
  const colorMap: Record<string, { qty: number; revenue: number }> = {}
  txs.forEach(tx => {
    const perItem = tx.items.length > 0
      ? tx.amount_usd / tx.items.reduce((s, i) => s + i.quantity, 0)
      : 0
    tx.items.forEach(item => {
      if (!colorMap[item.variant_name]) colorMap[item.variant_name] = { qty: 0, revenue: 0 }
      colorMap[item.variant_name].qty += item.quantity
      colorMap[item.variant_name].revenue += perItem * item.quantity
    })
  })

  return { txs, totalUSD, totalShipping, colorMap }
}
