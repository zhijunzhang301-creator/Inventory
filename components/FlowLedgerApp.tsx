'use client'

import { useState, useCallback, useMemo } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type {
  Customer, ProductVariant, TransactionWithItems,
  SaleFormState, ItemFormRow, Currency,
} from '@/types'
import { CURRENCIES, CURRENCY_SYMBOLS } from '@/types'
import {
  saveSale, deleteTransaction, createVariant,
  adjustVariantStock, setVariantStock, updateVariantCost, deleteCustomer as dbDeleteCustomer,
} from '@/lib/db'
import { formatUSD, formatCurrency, convertFromUSD } from '@/lib/exchange'

// ── Helpers ──────────────────────────────────────────────────

const COLOR_BG: Record<string, string> = {
  pink:   'rgba(255, 100, 150, 0.15)',
  blue:   'rgba(80,  160, 255, 0.15)',
  purple: 'rgba(160, 100, 255, 0.15)',
  green:  'rgba(100, 220, 120, 0.15)',
  yellow: 'rgba(255, 220,  60, 0.15)',
  orange: 'rgba(255, 150,  60, 0.15)',
  red:    'rgba(255,  80,  80, 0.15)',
  white:  'rgba(240, 240, 240, 0.12)',
  black:  'rgba(255, 255, 255, 0.08)',
}
const COLOR_TEXT: Record<string, string> = {
  pink: '#ff6496', blue: '#50a0ff', purple: '#a064ff',
  green: '#64dc78', yellow: '#ffdc3c', orange: '#ff963c',
  red: '#ff5050', white: '#ccc', black: '#aaa',
}

function ColorTag({ name }: { name: string }) {
  const bg = COLOR_BG[name] ?? 'rgba(255,255,255,0.1)'
  const color = COLOR_TEXT[name] ?? '#ccc'
  return (
    <span style={{
      background: bg, color, border: `1px solid ${color}22`,
      borderRadius: 99, padding: '1px 8px', fontSize: 12, fontWeight: 500,
      display: 'inline-flex', alignItems: 'center', gap: 4,
    }}>
      {name}
    </span>
  )
}

function uid() { return crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) }

function formatDate(d: string) {
  if (!d || d === '?') return 'Date unknown'
  try {
    const dt = new Date(d + 'T00:00:00')
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  } catch { return d }
}

function groupByDate(txs: TransactionWithItems[]) {
  const groups: Record<string, TransactionWithItems[]> = {}
  txs.forEach(tx => {
    const key = tx.date || '?'
    if (!groups[key]) groups[key] = []
    groups[key].push(tx)
  })
  return groups
}

const emptyForm = (variants: ProductVariant[] = []): SaleFormState => {
  const defaultVariant = variants[0]
  return {
  date: new Date().toISOString().slice(0, 10),
  time: new Date().toTimeString().slice(0, 5),
  customer_mode: 'select',
  customer_id: '',
  customer_name: '',
  is_one_time: false,
  amount: '',
  currency: 'CAD',
  shipping: '',
  items: [{ variant_id: defaultVariant?.id ?? '', variant_name: defaultVariant?.name ?? '', quantity: 1 }],
  note: '',
  }
}

// ── Prop types ───────────────────────────────────────────────

interface Props {
  initialTransactions: TransactionWithItems[]
  initialCustomers: Customer[]
  initialVariants: ProductVariant[]
  dbError: boolean
}

// ── Main component ───────────────────────────────────────────

export function FlowLedgerApp({ initialTransactions, initialCustomers, initialVariants, dbError }: Props) {
  const [tab, setTab] = useState<'log' | 'history' | 'stats' | 'inventory' | 'settings'>('log')
  const [transactions, setTransactions] = useState(initialTransactions)
  const [customers, setCustomers] = useState(initialCustomers)
  const [variants, setVariants] = useState(initialVariants)
  const [form, setForm] = useState<SaleFormState>(emptyForm(initialVariants))
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null)
  const [newColorName, setNewColorName] = useState('')
  const [newProductStock, setNewProductStock] = useState('')
const [addingColor, setAddingColor] = useState(false)
  const [newCustomerInput, setNewCustomerInput] = useState('')
  const [filterDate, setFilterDate] = useState('')
  const [filterCurrency, setFilterCurrency] = useState<Currency | ''>('')
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
const [displayCurrency, setDisplayCurrency] = useState<Currency>('USD')

  const showToast = useCallback((type: 'success' | 'error', msg: string) => {
    setToast({ type, msg })
    setTimeout(() => setToast(null), 3000)
  }, [])

  // ── Form helpers ─────────────────────────────────────────

  const updateForm = (patch: Partial<SaleFormState>) =>
    setForm(f => ({ ...f, ...patch }))

  const addItem = () => {
    const defaultVariant = variants[0]
    updateForm({
      items: [...form.items, {
        variant_id: defaultVariant?.id ?? '',
        variant_name: defaultVariant?.name ?? '',
        quantity: 1,
      }],
    })
  }

  const updateItem = (idx: number, patch: Partial<ItemFormRow>) => {
    const items = form.items.map((it, i) => i === idx ? { ...it, ...patch } : it)
    updateForm({ items })
  }

  const removeItem = (idx: number) => {
    updateForm({ items: form.items.filter((_, i) => i !== idx) })
  }

  const handleVariantChange = (idx: number, variantId: string) => {
    const v = variants.find(v => v.id === variantId)
    if (v) updateItem(idx, { variant_id: v.id, variant_name: v.name })
  }

  const handleSave = async () => {
    // Validation
    if (form.customer_mode === 'select' && !form.customer_id) {
      showToast('error', 'Please select a customer'); return
    }
    if (form.customer_mode === 'new' && !form.customer_name.trim()) {
      showToast('error', 'Please enter customer name'); return
    }
    if (!form.amount || isNaN(Number(form.amount)) || Number(form.amount) <= 0) {
      showToast('error', 'Enter a valid amount'); return
    }
    if (form.items.length === 0) {
      showToast('error', 'Add at least one item'); return
    }
    if (form.items.some(i => !i.variant_id || !i.variant_name)) {
      showToast('error', 'All items need a product'); return
    }
    const requestedByVariant = form.items.reduce<Record<string, number>>((acc, item) => {
      acc[item.variant_id] = (acc[item.variant_id] ?? 0) + item.quantity
      return acc
    }, {})
    const insufficient = Object.entries(requestedByVariant).find(([variantId, qty]) => {
      const variant = variants.find(v => v.id === variantId)
      return variant && (variant.stock_quantity ?? 0) < qty
    })
    if (insufficient) {
      const variant = variants.find(v => v.id === insufficient[0])
      showToast('error', `${variant?.name ?? 'Item'} only has ${variant?.stock_quantity ?? 0} in stock`); return
    }

    setSaving(true)
    try {
      // Resolve customer name for display
      let customerName = form.customer_name
      if (form.customer_mode === 'select') {
        customerName = customers.find(c => c.id === form.customer_id)?.name ?? ''
      }

      const formWithName = { ...form, customer_name: customerName }
      const newTx = await saveSale(formWithName)
      setTransactions(prev => [newTx, ...prev])
      setVariants(prev => prev.map(v => ({
        ...v,
        stock_quantity: (v.stock_quantity ?? 0) - (requestedByVariant[v.id] ?? 0),
      })))

      if (newTx.customer) {
        setCustomers(prev => [...prev, newTx.customer!].sort((a, b) => a.name.localeCompare(b.name)))
      }

      showToast('success', `Saved $${form.amount} ${form.currency} from ${customerName}`)
      setForm(emptyForm(variants))
    } catch (e: any) {
      showToast('error', e?.message ?? 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      const tx = transactions.find(t => t.id === id)
      await deleteTransaction(id)
      setTransactions(prev => prev.filter(t => t.id !== id))
      if (tx) {
        const restoredByVariant = tx.items.reduce<Record<string, number>>((acc, item) => {
          if (item.variant_id) acc[item.variant_id] = (acc[item.variant_id] ?? 0) + item.quantity
          return acc
        }, {})
        setVariants(prev => prev.map(v => ({
          ...v,
          stock_quantity: (v.stock_quantity ?? 0) + (restoredByVariant[v.id] ?? 0),
        })))
      }
      setDeleteConfirm(null)
    } catch (e: any) {
      showToast('error', e?.message ?? 'Delete failed')
    }
  }

  const handleAddColor = async () => {
    const name = newColorName.trim().toLowerCase()
    const stock = Math.max(0, Math.floor(Number(newProductStock) || 0))
    if (!name) return
    if (variants.some(v => v.name === name)) {
      showToast('error', 'Product already exists'); return
    }
    try {
      const newV = await createVariant(name, 0, stock)
      setVariants(prev => [...prev, newV])
      const emptyIdx = form.items.findIndex(item => !item.variant_id)
      const nextItem = { variant_id: newV.id, variant_name: newV.name, quantity: 1 }
      updateForm({
        items: emptyIdx >= 0
          ? form.items.map((item, idx) => idx === emptyIdx ? nextItem : item)
          : [...form.items, nextItem],
      })
      setNewColorName('')
      setNewProductStock('')
      setAddingColor(false)
    } catch {
      // Offline mode: create local variant
      const localV: ProductVariant = {
        id: uid(), name, cost_per_unit: 0, stock_quantity: stock, created_at: new Date().toISOString()
      }
      setVariants(prev => [...prev, localV])
      const emptyIdx = form.items.findIndex(item => !item.variant_id)
      const nextItem = { variant_id: localV.id, variant_name: localV.name, quantity: 1 }
      updateForm({
        items: emptyIdx >= 0
          ? form.items.map((item, idx) => idx === emptyIdx ? nextItem : item)
          : [...form.items, nextItem],
      })
      setNewColorName('')
      setNewProductStock('')
      setAddingColor(false)
    }
  }

  // ── Stats ─────────────────────────────────────────────────

  const stats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    const todayTxs = transactions.filter(t => t.date === today)
    const totalUSD = transactions.reduce((s, t) => s + (t.amount_usd || t.amount), 0)
    const todayUSD = todayTxs.reduce((s, t) => s + (t.amount_usd || t.amount), 0)
    const totalTxs = transactions.length

    const colorMap: Record<string, { qty: number; revenue: number }> = {}
    transactions.forEach(tx => {
      const totalQty = tx.items.reduce((s, i) => s + i.quantity, 0)
      tx.items.forEach(item => {
        if (!colorMap[item.variant_name]) colorMap[item.variant_name] = { qty: 0, revenue: 0 }
        colorMap[item.variant_name].qty += item.quantity
        if (totalQty > 0) {
          colorMap[item.variant_name].revenue += (tx.amount_usd || tx.amount) * item.quantity / totalQty
        }
      })
    })

    const customerMap: Record<string, { name: string; total: number; count: number }> = {}
    transactions.forEach(tx => {
      const key = tx.customer_name
      if (!customerMap[key]) customerMap[key] = { name: key, total: 0, count: 0 }
      customerMap[key].total += tx.amount_usd || tx.amount
      customerMap[key].count++
    })

    const currencyBreakdown: Record<string, number> = {}
    transactions.forEach(tx => {
      if (!currencyBreakdown[tx.input_currency]) currencyBreakdown[tx.input_currency] = 0
      currencyBreakdown[tx.input_currency] += tx.amount
    })

    return { totalUSD, todayUSD, totalTxs, colorMap, customerMap, currencyBreakdown }
  }, [transactions])

  // ── Filtered transactions for history ────────────────────

  const filteredTxs = useMemo(() => {
    let txs = [...transactions]
    if (filterDate) txs = txs.filter(t => t.date === filterDate)
    if (filterCurrency) txs = txs.filter(t => t.input_currency === filterCurrency)
    return txs
  }, [transactions, filterDate, filterCurrency])

  // ── Render ─────────────────────────────────────────────────

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      {/* Toast */}
      {toast && (
        <div className="animate-in" style={{
          position: 'fixed', top: 16, right: 16, zIndex: 9999,
          background: toast.type === 'success' ? 'var(--success-dim)' : 'var(--danger-dim)',
          border: `1px solid ${toast.type === 'success' ? 'var(--success)' : 'var(--danger)'}44`,
          color: toast.type === 'success' ? 'var(--success)' : 'var(--danger)',
          borderRadius: 'var(--radius)', padding: '10px 16px',
          fontSize: 13, fontWeight: 500,
        }}>
          {toast.msg}
        </div>
      )}

      {/* Delete confirm modal */}
      {deleteConfirm && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: 'rgba(0,0,0,0.7)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div className="slide-up" style={{
            background: 'var(--bg-raised)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius)', padding: 24, maxWidth: 320, width: '90%',
          }}>
            <p style={{ marginBottom: 8, fontWeight: 500 }}>Delete transaction?</p>
            <p style={{ color: 'var(--text-2)', fontSize: 13, marginBottom: 20 }}>This action cannot be undone.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setDeleteConfirm(null)} style={{
                flex: 1, height: 36, background: 'transparent',
                border: '1px solid var(--border)', color: 'var(--text-2)',
              }}>
                Cancel
              </button>
              <button onClick={() => handleDelete(deleteConfirm)} style={{
                flex: 1, height: 36,
                background: 'var(--danger-dim)',
                border: '1px solid var(--danger)44',
                color: 'var(--danger)',
              }}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DB error banner */}
      {dbError && (
        <div style={{
          background: 'var(--warn-dim)', border: '1px solid var(--warn)44',
          color: 'var(--warn)', padding: '10px 20px', fontSize: 13,
          textAlign: 'center',
        }}>
          ⚠ Supabase not connected — running in demo mode. Set up .env.local to persist data.
        </div>
      )}

      {/* Layout */}
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '0 16px' }}>

{/* Header */}
        <div style={{
          padding: '28px 0 20px',
          borderBottom: '1px solid var(--border)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between',
        }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-0.3px' }}>
              Flow<span style={{ color: 'var(--accent)' }}>Ledger</span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-2)', marginTop: 2 }}>
              international sales tracker
            </div>
          </div>
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: 'var(--text-2)' }}>all time</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--accent)' }}>
                {displayCurrency === 'USD' ? formatUSD(stats.totalUSD) : formatCurrency(Math.round(stats.totalUSD * 1), displayCurrency)}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: 'var(--text-2)' }}>today</div>
              <div style={{ fontSize: 18, fontWeight: 600 }}>
                {displayCurrency === 'USD' ? formatUSD(stats.todayUSD) : formatCurrency(Math.round(stats.todayUSD * 1), displayCurrency)}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: 'var(--text-2)' }}>display</div>
              <select
                value={displayCurrency}
                onChange={e => setDisplayCurrency(e.target.value as Currency)}
                style={{
                  fontSize: 13, fontWeight: 600,
                  background: 'var(--bg-raised)', border: '1px solid var(--border)',
                  color: 'var(--text)', borderRadius: 'var(--radius-sm)',
                  padding: '2px 6px', cursor: 'pointer',
                }}
              >
                {CURRENCIES.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 2, padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
          {(['log', 'history', 'stats', 'inventory', 'settings'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} style={{
              padding: '6px 14px', height: 32,
              background: tab === t ? 'var(--bg-raised)' : 'transparent',
              border: tab === t ? '1px solid var(--border)' : '1px solid transparent',
              color: tab === t ? 'var(--text)' : 'var(--text-2)',
              fontWeight: tab === t ? 500 : 400,
              textTransform: 'capitalize',
            }}>
              {t === 'log' ? '+ New sale' : t}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div style={{ paddingTop: 24, paddingBottom: 48 }}>
          {tab === 'log' && <LogTab
            form={form} updateForm={updateForm}
            customers={customers} variants={variants}
            addItem={addItem} updateItem={updateItem} removeItem={removeItem}
            handleVariantChange={handleVariantChange}
            handleSave={handleSave} saving={saving}
            addingColor={addingColor} setAddingColor={setAddingColor}
            newColorName={newColorName} setNewColorName={setNewColorName}
            newProductStock={newProductStock} setNewProductStock={setNewProductStock}
            handleAddColor={handleAddColor}
          />}
{tab === 'history' && <HistoryTab
            transactions={filteredTxs}
            filterDate={filterDate} setFilterDate={setFilterDate}
            filterCurrency={filterCurrency} setFilterCurrency={setFilterCurrency}
            onDelete={(id) => setDeleteConfirm(id)}
            displayCurrency={displayCurrency}
          />}
{tab === 'stats' && <StatsTab stats={stats} transactions={transactions} displayCurrency={displayCurrency} />}
          {tab === 'inventory' && <InventoryTab
            variants={variants}
            setVariants={setVariants}
            showToast={showToast}
          />}
          {tab === 'settings' && <SettingsTab
            variants={variants} setVariants={setVariants}
            customers={customers} setCustomers={setCustomers}
            showToast={showToast}
          />}
        </div>
      </div>
    </div>
  )
}

// ── Log Tab ───────────────────────────────────────────────────

interface LogTabProps {
  form: SaleFormState
  updateForm: (p: Partial<SaleFormState>) => void
  customers: Customer[]
  variants: ProductVariant[]
  addItem: () => void
  updateItem: (i: number, p: Partial<ItemFormRow>) => void
  removeItem: (i: number) => void
  handleVariantChange: (i: number, id: string) => void
  handleSave: () => void
  saving: boolean
  addingColor: boolean
  setAddingColor: (v: boolean) => void
  newColorName: string
  setNewColorName: (v: string) => void
  newProductStock: string
  setNewProductStock: (v: string) => void
  handleAddColor: () => void
}

function LogTab({
  form, updateForm, customers, variants,
  addItem, updateItem, removeItem, handleVariantChange,
  handleSave, saving,
  addingColor, setAddingColor, newColorName, setNewColorName,
  newProductStock, setNewProductStock, handleAddColor,
}: LogTabProps) {
  return (
    <div className="slide-up" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* Date + Time */}
      <Section title="when">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <Field label="Date">
            <input type="date" value={form.date}
              onChange={e => updateForm({ date: e.target.value })} />
          </Field>
          <Field label="Time (optional)">
            <input type="time" value={form.time}
              onChange={e => updateForm({ time: e.target.value })} />
          </Field>
        </div>
      </Section>

      {/* Customer */}
      <Section title="customer">
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <button onClick={() => updateForm({ customer_mode: 'select' })} style={{
            height: 28, padding: '0 12px', fontSize: 12,
            background: form.customer_mode === 'select' ? 'var(--accent-dim)' : 'transparent',
            border: `1px solid ${form.customer_mode === 'select' ? 'var(--accent-border)' : 'var(--border)'}`,
            color: form.customer_mode === 'select' ? 'var(--accent)' : 'var(--text-2)',
          }}>
            Existing
          </button>
          <button onClick={() => updateForm({ customer_mode: 'new' })} style={{
            height: 28, padding: '0 12px', fontSize: 12,
            background: form.customer_mode === 'new' ? 'var(--accent-dim)' : 'transparent',
            border: `1px solid ${form.customer_mode === 'new' ? 'var(--accent-border)' : 'var(--border)'}`,
            color: form.customer_mode === 'new' ? 'var(--accent)' : 'var(--text-2)',
          }}>
            New buyer
          </button>
        </div>

        {form.customer_mode === 'select' ? (
          <select value={form.customer_id}
            onChange={e => updateForm({ customer_id: e.target.value })}>
            <option value="">Select customer...</option>
            {customers.map(c => (
              <option key={c.id} value={c.id}>{c.name} {c.country ? `(${c.country})` : ''}</option>
            ))}
          </select>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <input type="text" placeholder="Customer name"
              value={form.customer_name}
              onChange={e => updateForm({ customer_name: e.target.value })} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--text-2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={form.is_one_time}
                onChange={e => updateForm({ is_one_time: e.target.checked })}
                style={{ width: 14, height: 14 }} />
              One-time buyer (don't save to contacts)
            </label>
          </div>
        )}
      </Section>

      {/* Amount */}
      <Section title="amount">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr', gap: 10 }}>
          <Field label="Currency">
            <select value={form.currency}
              onChange={e => updateForm({ currency: e.target.value as Currency })}>
              {CURRENCIES.map(c => (
                <option key={c} value={c}>{CURRENCY_SYMBOLS[c]} {c}</option>
              ))}
            </select>
          </Field>
          <Field label="Amount">
            <input type="number" min="0" step="0.01"
              placeholder="0.00"
              value={form.amount}
              onChange={e => updateForm({ amount: e.target.value })} />
          </Field>
          <Field label="Shipping (USD)">
            <input type="number" min="0" step="0.01"
              placeholder="0"
              value={form.shipping}
              onChange={e => updateForm({ shipping: e.target.value })} />
          </Field>
        </div>
      </Section>

      {/* Items */}
              <Section title="items">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {form.items.map((item, idx) => (
            <div key={idx} style={{
              display: 'flex', gap: 8, alignItems: 'center',
              background: 'var(--bg-raised)', borderRadius: 'var(--radius-sm)',
              padding: '8px 10px', border: '1px solid var(--border)',
            }}>
              <select
                value={item.variant_id}
                onChange={e => handleVariantChange(idx, e.target.value)}
                style={{ flex: 1 }}
              >
                <option value="">Select product...</option>
                {variants.map(v => (
                  <option key={v.id} value={v.id}>{v.name} ({v.stock_quantity ?? 0} left)</option>
                ))}
              </select>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <button onClick={() => updateItem(idx, { quantity: Math.max(1, item.quantity - 1) })}
                  style={{ width: 28, height: 28, background: 'var(--bg-input)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                  −
                </button>
                <span style={{ fontSize: 14, fontWeight: 500, minWidth: 24, textAlign: 'center' }}>
                  {item.quantity}
                </span>
                <button onClick={() => updateItem(idx, { quantity: item.quantity + 1 })}
                  style={{ width: 28, height: 28, background: 'var(--bg-input)', border: '1px solid var(--border)', color: 'var(--text-2)' }}>
                  +
                </button>
              </div>

              {item.variant_name && <ColorTag name={item.variant_name} />}
              {item.variant_id && (
                <span style={{ fontSize: 12, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                  {variants.find(v => v.id === item.variant_id)?.stock_quantity ?? 0} left
                </span>
              )}

              <button onClick={() => removeItem(idx)}
                style={{ width: 24, height: 24, background: 'transparent', border: 'none', color: 'var(--text-3)', fontSize: 16, lineHeight: 1, flexShrink: 0 }}>
                ×
              </button>
            </div>
          ))}

          {/* Add item / color row */}
          <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
            <button onClick={addItem} style={{
              height: 32, padding: '0 12px',
              background: 'transparent', border: '1px dashed var(--border)',
              color: 'var(--text-2)', fontSize: 12,
            }}>
              + add item
            </button>
            {!addingColor ? (
              <button onClick={() => setAddingColor(true)} style={{
                height: 32, padding: '0 12px',
                background: 'transparent', border: '1px dashed var(--border)',
                color: 'var(--text-2)', fontSize: 12,
              }}>
                + new product
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 6, flex: 1 }}>
                <input type="text" placeholder="Product name..."
                  value={newColorName}
                  onChange={e => setNewColorName(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddColor()}
                  style={{ height: 32, flex: 1 }} />
                <input type="number" min="0" step="1" placeholder="Stock"
                  value={newProductStock}
                  onChange={e => setNewProductStock(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddColor()}
                  style={{ height: 32, width: 84 }} />
                <button onClick={handleAddColor} style={{
                  height: 32, padding: '0 12px',
                  background: 'var(--accent)', color: '#000',
                  border: 'none', fontWeight: 600, fontSize: 12,
                }}>
                  Add
                </button>
                <button onClick={() => { setAddingColor(false); setNewColorName(''); setNewProductStock('') }} style={{
                  height: 32, padding: '0 10px',
                  background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)',
                }}>
                  ×
                </button>
              </div>
            )}
          </div>
        </div>
      </Section>

      {/* Note */}
      <Section title="note (optional)">
        <input type="text" placeholder="e.g. gift wrap, paid via e-transfer, partial payment..."
          value={form.note}
          onChange={e => updateForm({ note: e.target.value })} />
      </Section>

      {/* Save */}
      <button onClick={handleSave} disabled={saving} style={{
        width: '100%', height: 44,
        background: saving ? 'rgba(212,255,94,0.3)' : 'var(--accent)',
        border: 'none', color: '#000', fontWeight: 600, fontSize: 15,
        borderRadius: 'var(--radius)',
        letterSpacing: '-0.2px',
      }}>
        {saving ? 'Saving...' : 'Save sale'}
      </button>
    </div>
  )
}

// ── History Tab ───────────────────────────────────────────────

interface HistoryTabProps {
  transactions: TransactionWithItems[]
  filterDate: string
  setFilterDate: (v: string) => void
  filterCurrency: Currency | ''
  setFilterCurrency: (v: Currency | '') => void
  onDelete: (id: string) => void
  displayCurrency: Currency
}

function HistoryTab({ transactions, filterDate, setFilterDate, filterCurrency, setFilterCurrency, onDelete, displayCurrency }: HistoryTabProps) {
  const grouped = groupByDate(transactions)
  const dates = Object.keys(grouped).sort((a, b) => {
    if (a === '?') return 1; if (b === '?') return -1
    return a < b ? 1 : -1
  })

  const totalShown = transactions.reduce((s, t) => s + (t.amount_usd || t.amount), 0)

  return (
    <div className="slide-up">
      {/* Filters */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
        <input type="date" value={filterDate}
          onChange={e => setFilterDate(e.target.value)}
          style={{ flex: 1 }} />
        <select value={filterCurrency}
          onChange={e => setFilterCurrency(e.target.value as Currency | '')}
          style={{ flex: 1 }}>
          <option value="">All currencies</option>
          {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        {(filterDate || filterCurrency) && (
          <button onClick={() => { setFilterDate(''); setFilterCurrency('') }} style={{
            height: 36, padding: '0 12px',
            background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-2)',
          }}>
            Clear
          </button>
        )}
      </div>

      {/* Summary */}
      <div style={{
        background: 'var(--bg-surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius)', padding: '12px 16px',
        display: 'flex', justifyContent: 'space-between',
        marginBottom: 20, fontSize: 13, color: 'var(--text-2)',
      }}>
        <span>{transactions.length} transactions</span>
        <span style={{ fontWeight: 500, color: 'var(--text)' }}>{formatUSD(totalShown)} USD</span>
      </div>

      {dates.length === 0 ? (
        <div style={{ color: 'var(--text-3)', textAlign: 'center', padding: '3rem 0', fontSize: 14 }}>
          No transactions found
        </div>
      ) : dates.map(date => {
        const txs = grouped[date]
        const dayTotal = txs.reduce((s, t) => s + (t.amount_usd || t.amount), 0)
        return (
          <div key={date} style={{ marginBottom: 24 }}>
            <div style={{
              fontSize: 12, fontWeight: 600, color: 'var(--text-2)',
              textTransform: 'uppercase', letterSpacing: '0.08em',
              display: 'flex', justifyContent: 'space-between',
              marginBottom: 8, paddingBottom: 6,
              borderBottom: '1px solid var(--border)',
            }}>
              <span>{formatDate(date)}</span>
              <span style={{ color: 'var(--text)' }}>{formatUSD(dayTotal)}</span>
            </div>

            {txs.map(tx => (
              <TxRow key={tx.id} tx={tx} onDelete={onDelete} />
            ))}
          </div>
        )
      })}
    </div>
  )
}

function TxRow({ tx, onDelete }: { tx: TransactionWithItems; onDelete: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const totalQty = tx.items.reduce((s, i) => s + i.quantity, 0)

  return (
    <div style={{
      border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
      marginBottom: 6, overflow: 'hidden',
    }}>
      <div
        onClick={() => setExpanded(e => !e)}
        style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '10px 14px', cursor: 'pointer',
          background: 'var(--bg-surface)',
        }}
      >
        {/* Time */}
        <span style={{ fontSize: 12, color: 'var(--text-3)', minWidth: 38 }}>
          {tx.time || '—'}
        </span>

        {/* Name */}
        <span style={{ fontWeight: 500, flex: 1, fontSize: 14 }}>
          {tx.customer_name}
          {tx.is_one_time && (
            <span style={{ fontSize: 11, color: 'var(--text-3)', marginLeft: 6, fontWeight: 400 }}>
              one-time
            </span>
          )}
        </span>

        {/* Items summary */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {tx.items.slice(0, 3).map((item, i) => (
            <ColorTag key={i} name={item.variant_name} />
          ))}
          {tx.items.length > 3 && (
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>+{tx.items.length - 3}</span>
          )}
        </div>

        {/* Amount */}
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 15 }}>
            {CURRENCY_SYMBOLS[tx.input_currency as Currency]}{tx.amount}
          </div>
          {tx.input_currency !== 'USD' && (
            <div style={{ fontSize: 11, color: 'var(--text-3)' }}>
              ≈{formatUSD(tx.amount_usd || tx.amount)}
            </div>
          )}
        </div>

        <span style={{ color: 'var(--text-3)', fontSize: 11, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }}>▼</span>
      </div>

      {expanded && (
        <div className="animate-in" style={{
          padding: '12px 14px', background: 'var(--bg-raised)',
          borderTop: '1px solid var(--border)',
        }}>
          {/* Items detail */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
            {tx.items.map((item, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <ColorTag name={item.variant_name} />
                <span style={{ color: 'var(--text-2)' }}>×{item.quantity}</span>
                <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-3)' }}>
                  Cost: {formatUSD(item.cost_per_unit * item.quantity)}
                </span>
              </div>
            ))}
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 4 }}>
              {totalQty} unit{totalQty !== 1 ? 's' : ''} total
            </div>
          </div>

          {/* Cost breakdown & profit */}
          {(() => {
            const totalCost = tx.items.reduce((sum, item) => sum + (item.cost_per_unit * item.quantity), 0)
            const revenue = tx.amount_usd || tx.amount
            const profit = revenue - totalCost - (tx.shipping || 0)
            const profitMargin = revenue > 0 ? (profit / revenue * 100).toFixed(1) : '0'

            return (
              <div style={{
                display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10,
                padding: '10px', background: 'var(--bg-input)', borderRadius: 'var(--radius-sm)',
                marginBottom: 12, fontSize: 12,
              }}>
                <div>
                  <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Revenue</div>
                  <div style={{ fontWeight: 600, color: 'var(--text)' }}>{formatUSD(revenue)}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Cost</div>
                  <div style={{ fontWeight: 600, color: 'var(--text)' }}>{formatUSD(totalCost + (tx.shipping || 0))}</div>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Profit</div>
                  <div style={{
                    fontWeight: 600,
                    color: profit >= 0 ? 'var(--success)' : 'var(--danger)',
                    fontSize: 14,
                  }}>
                    {formatUSD(profit)} ({profitMargin}%)
                  </div>
                </div>
              </div>
            )
          })()}

          {/* Meta */}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-3)', marginBottom: 12 }}>
            <span>Currency: {tx.input_currency}</span>
            {tx.exchange_rate !== 1 && <span>Rate: 1 USD = {tx.exchange_rate?.toFixed(4)} {tx.input_currency}</span>}
            {tx.shipping > 0 && <span>Shipping: {formatUSD(tx.shipping)}</span>}
            {tx.note && <span>Note: {tx.note}</span>}
          </div>

          <button onClick={() => onDelete(tx.id)} style={{
            height: 28, padding: '0 10px',
            background: 'var(--danger-dim)',
            border: '1px solid var(--danger)33',
            color: 'var(--danger)', fontSize: 12,
          }}>
            Delete
          </button>
        </div>
      )}
    </div>
  )
}

// ── Stats Tab ─────────────────────────────────────────────────

function StatsTab({ stats, transactions, displayCurrency }: { stats: any; transactions: TransactionWithItems[]; displayCurrency: Currency }) {
  const topColors = Object.entries(stats.colorMap as Record<string, { qty: number; revenue: number }>)
    .sort((a, b) => b[1].revenue - a[1].revenue)

  const topCustomers = Object.entries(stats.customerMap as Record<string, { name: string; total: number; count: number }>)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 10)

  const maxRevenue = topColors[0]?.[1].revenue ?? 1

  return (
    <div className="slide-up" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Top stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
        {[
{ label: 'Total revenue', value: displayCurrency === 'USD' ? formatUSD(stats.totalUSD) : formatCurrency(Math.round(stats.totalUSD * 1), displayCurrency) },
          { label: 'Today', value: displayCurrency === 'USD' ? formatUSD(stats.todayUSD) : formatCurrency(Math.round(stats.todayUSD * 1), displayCurrency) },
          { label: 'Transactions', value: String(stats.totalTxs) },
        ].map(s => (
          <div key={s.label} style={{
            background: 'var(--bg-surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius)', padding: '14px 16px',
          }}>
            <div style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 6 }}>{s.label}</div>
            <div style={{ fontSize: 22, fontWeight: 600 }}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Currency breakdown */}
      <Section title="by currency">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {Object.entries(stats.currencyBreakdown as Record<string, number>)
            .sort((a, b) => b[1] - a[1])
            .map(([cur, amt]) => (
              <div key={cur} style={{
                display: 'flex', justifyContent: 'space-between',
                padding: '8px 12px', background: 'var(--bg-raised)',
                borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
                fontSize: 14,
              }}>
                <span style={{ color: 'var(--text-2)' }}>{cur}</span>
                <span style={{ fontWeight: 500 }}>
                  {CURRENCY_SYMBOLS[cur as Currency]}{(amt as number).toFixed(2)}
                </span>
              </div>
            ))}
        </div>
      </Section>

      {/* Color performance */}
      <Section title="product performance">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {topColors.map(([name, { qty, revenue }]) => (
            <div key={name}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontSize: 13 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ColorTag name={name} />
                  <span style={{ color: 'var(--text-2)' }}>{qty} units</span>
                </div>
                <span style={{ fontWeight: 500 }}>{formatUSD(revenue)}</span>
              </div>
              <div style={{ height: 4, background: 'var(--border)', borderRadius: 99 }}>
                <div style={{
                  height: '100%', borderRadius: 99,
                  background: COLOR_TEXT[name] ?? 'var(--accent)',
                  width: `${(revenue / maxRevenue) * 100}%`,
                  transition: 'width 0.5s ease',
                }} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* Top customers */}
      <Section title="top customers">
        {topCustomers.map(([, c]) => (
          <div key={c.name} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '9px 0', borderBottom: '1px solid var(--border)', fontSize: 14,
          }}>
            <span>{c.name}</span>
            <span style={{ color: 'var(--text-2)', fontSize: 13 }}>
              {c.count} order{c.count !== 1 ? 's' : ''} ·{' '}
              <span style={{ fontWeight: 500, color: 'var(--text)' }}>{formatUSD(c.total)}</span>
            </span>
          </div>
        ))}
      </Section>
    </div>
  )
}

// ── Inventory Tab ─────────────────────────────────────────────

interface PurchaseRow {
  id: string
  variantId: string
  variantName: string
  isNewVariant: boolean
  quantity: number
  baseCost: number
}

function InventoryTab({
  variants, setVariants, showToast,
}: {
  variants: ProductVariant[]
  setVariants: Dispatch<SetStateAction<ProductVariant[]>>
  showToast: (type: 'success' | 'error', msg: string) => void
}) {
  const [purchaseRows, setPurchaseRows] = useState<PurchaseRow[]>([
    { id: uid(), variantId: '', variantName: '', isNewVariant: false, quantity: 1, baseCost: 0 }
  ])
  const [domesticShippingTotal, setDomesticShippingTotal] = useState('')
  const [internationalShippingTotal, setInternationalShippingTotal] = useState('')
  const [purchaseNote, setPurchaseNote] = useState('')

  const [editingVariantId, setEditingVariantId] = useState<string | null>(null)
  const [editBaseCost, setEditBaseCost] = useState('')
  const [editQuantity, setEditQuantity] = useState('')
  const [editDomesticShipping, setEditDomesticShipping] = useState('')
  const [editInternationalShipping, setEditInternationalShipping] = useState('')

  const totalUnits = variants.reduce((sum, variant) => sum + (variant.stock_quantity ?? 0), 0)
  const lowStock = variants.filter(variant => (variant.stock_quantity ?? 0) <= 3).length

  // 计算单行的运费分摊
  const calculateShippingPerUnit = (rowIndex: number) => {
    const totalQty = purchaseRows.reduce((sum, row) => sum + row.quantity, 0)
    if (totalQty === 0) return 0
    
    const domestic = Number(domesticShippingTotal) || 0
    const international = Number(internationalShippingTotal) || 0
    const totalShipping = domestic + international
    
    const rowQty = purchaseRows[rowIndex]?.quantity || 1
    return (totalShipping / totalQty) * rowQty
  }

  // 计算总运费
  const calculateTotalShipping = () => {
    return (Number(domesticShippingTotal) || 0) + (Number(internationalShippingTotal) || 0)
  }

  // 添加行
  const addPurchaseRow = () => {
    setPurchaseRows(prev => [...prev, {
      id: uid(), variantId: '', variantName: '', isNewVariant: false, quantity: 1, baseCost: 0
    }])
  }

  // 移除行
  const removePurchaseRow = (id: string) => {
    if (purchaseRows.length > 1) {
      setPurchaseRows(prev => prev.filter(r => r.id !== id))
    } else {
      showToast('error', 'At least one item required')
    }
  }

  // 更新行
  const updatePurchaseRow = (id: string, patch: Partial<PurchaseRow>) => {
    setPurchaseRows(prev => prev.map(r => r.id === id ? { ...r, ...patch } : r))
  }

  // 处理变量选择
  const handleVariantSelect = (rowId: string, variantId: string) => {
    if (variantId === '__new__') {
      updatePurchaseRow(rowId, { isNewVariant: true, variantId: '', variantName: '', baseCost: 0 })
    } else {
      const variant = variants.find(v => v.id === variantId)
      if (variant) {
        updatePurchaseRow(rowId, {
          isNewVariant: false,
          variantId,
          variantName: variant.name,
          baseCost: variant.base_cost_per_unit ?? variant.cost_per_unit ?? 0
        })
      }
    }
  }

  // 保存采购订单
  const handleSavePurchase = async () => {
    // 验证
    const validRows = purchaseRows.filter(r => {
      if (r.isNewVariant && !r.variantName.trim()) return false
      if (!r.isNewVariant && !r.variantId) return false
      if (r.quantity <= 0) return false
      return true
    })

    if (validRows.length === 0) {
      showToast('error', 'Add at least one valid item')
      return
    }

    const totalQty = validRows.reduce((sum, r) => sum + r.quantity, 0)
    const totalShipping = calculateTotalShipping()
    const shippingPerUnit = totalQty > 0 ? totalShipping / totalQty : 0

    try {
      const updatedVariants = [...variants]

      // 处理每一行
      for (const row of validRows) {
        let variant = updatedVariants.find(v => 
          row.isNewVariant ? v.name === row.variantName.toLowerCase() : v.id === row.variantId
        )

        if (!variant) {
          // 创建新变量
          if (row.isNewVariant) {
            const newVariant = await createVariant(row.variantName.toLowerCase(), row.baseCost, row.quantity)
            variant = {
              ...newVariant,
              base_cost_per_unit: row.baseCost,
              domestic_shipping: Number(domesticShippingTotal) || 0,
              international_shipping: Number(internationalShippingTotal) || 0,
            }
            updatedVariants.push(variant)
          }
        } else {
          // 更新现有变量库存
          variant.stock_quantity = (variant.stock_quantity ?? 0) + row.quantity
          variant.base_cost_per_unit = row.baseCost
          variant.domestic_shipping = Number(domesticShippingTotal) || 0
          variant.international_shipping = Number(internationalShippingTotal) || 0
          
          try {
            await adjustVariantStock(variant.id, row.quantity, 'purchase', purchaseNote || 'Bulk inventory purchase')
          } catch {
            // 离线模式，继续
          }
        }
      }

      setVariants(updatedVariants.sort((a, b) => a.name.localeCompare(b.name)))
      
      // 重置表单
      setPurchaseRows([{ id: uid(), variantId: '', variantName: '', isNewVariant: false, quantity: 1, baseCost: 0 }])
      setDomesticShippingTotal('')
      setInternationalShippingTotal('')
      setPurchaseNote('')
      
      showToast('success', `✓ Added ${validRows.length} product${validRows.length !== 1 ? 's' : ''} (${totalQty} units)`)
    } catch (e: any) {
      showToast('error', e?.message ?? 'Failed to save purchase')
    }
  }

  // Calculate total cost per unit (base + allocated shipping)
  const calculateTotalCostPerUnit = (v: ProductVariant, quantity: number = 1) => {
    const baseCost = v.base_cost_per_unit ?? v.cost_per_unit ?? 0
    const domesticShipping = v.domestic_shipping ?? 0
    const internationalShipping = v.international_shipping ?? 0
    const totalShipping = domesticShipping + internationalShipping
    const shippingPerUnit = quantity > 0 ? totalShipping / quantity : 0
    return baseCost + shippingPerUnit
  }

  // Calculate total acquisition cost
  const calculateTotalCost = (v: ProductVariant) => {
    const baseCost = v.base_cost_per_unit ?? v.cost_per_unit ?? 0
    const quantity = v.stock_quantity ?? 0
    const domesticShipping = v.domestic_shipping ?? 0
    const internationalShipping = v.international_shipping ?? 0
    return (baseCost * quantity) + domesticShipping + internationalShipping
  }

  const handleSetStock = async (id: string, quantity: number) => {
    try {
      const updated = await setVariantStock(id, quantity)
      setVariants(prev => prev.map(v => v.id === updated.id ? updated : v))
    } catch (e: any) {
      if (!variants.some(v => v.id === id)) {
        showToast('error', e?.message ?? 'Failed to set stock'); return
      }
      setVariants(prev => prev.map(v => (
        v.id === id ? { ...v, stock_quantity: Math.max(0, Math.floor(quantity)) } : v
      )))
    }
  }

  const handleEditStart = (v: ProductVariant) => {
    setEditingVariantId(v.id)
    setEditBaseCost(String(v.base_cost_per_unit ?? v.cost_per_unit ?? 0))
    setEditQuantity(String(v.stock_quantity ?? 0))
    setEditDomesticShipping(String(v.domestic_shipping ?? 0))
    setEditInternationalShipping(String(v.international_shipping ?? 0))
  }

  const handleEditSave = async (id: string) => {
    const baseCost = Number(editBaseCost) || 0
    const quantity = Math.max(0, Math.floor(Number(editQuantity) || 0))
    const domestic = Number(editDomesticShipping) || 0
    const international = Number(editInternationalShipping) || 0

    try {
      await updateVariantCost(id, baseCost)
      setVariants(prev => prev.map(v => (
        v.id === id ? {
          ...v,
          cost_per_unit: baseCost,
          base_cost_per_unit: baseCost,
          stock_quantity: quantity,
          domestic_shipping: domestic,
          international_shipping: international,
        } : v
      )))
      setEditingVariantId(null)
      showToast('success', 'Product updated')
    } catch {
      setVariants(prev => prev.map(v => (
        v.id === id ? {
          ...v,
          cost_per_unit: baseCost,
          base_cost_per_unit: baseCost,
          stock_quantity: quantity,
          domestic_shipping: domestic,
          international_shipping: international,
        } : v
      )))
      setEditingVariantId(null)
      showToast('success', 'Product updated locally')
    }
  }

  return (
    <div className="slide-up" style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
        {[
          { label: 'Products', value: String(variants.length) },
          { label: 'Units in stock', value: String(totalUnits) },
          { label: 'Low stock', value: String(lowStock) },
        ].map(s => (
          <div key={s.label} style={{
            background: 'var(--bg-surface)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius)', padding: '14px 16px',
          }}>
            <div style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 6 }}>{s.label}</div>
            <div style={{ fontSize: 22, fontWeight: 600 }}>{s.value}</div>
          </div>
        ))}
      </div>

      <Section title="purchase inventory (bulk)">
        {/* 采购行表格 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
          {/* 表头 */}
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 8, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase' }}>Product</div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase' }}>Qty</div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase' }}>Cost/unit</div>
            <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase' }}>Subtotal</div>
            <div style={{ width: 24 }}></div>
          </div>

          {/* 行 */}
          {purchaseRows.map((row, idx) => {
            const subtotal = row.quantity * row.baseCost
            return (
              <div key={row.id} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                {row.isNewVariant ? (
                  <input type="text" placeholder="New product name..."
                    value={row.variantName}
                    onChange={e => updatePurchaseRow(row.id, { variantName: e.target.value })}
                    style={{ fontSize: 13 }}
                  />
                ) : (
                  <select value={row.variantId}
                    onChange={e => handleVariantSelect(row.id, e.target.value)}
                    style={{ fontSize: 13 }}>
                    <option value="">Select product...</option>
                    {variants.map(v => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.stock_quantity ?? 0} in stock)
                      </option>
                    ))}
                    <option value="__new__" style={{ fontWeight: 600, color: 'var(--accent)' }}>+ New product</option>
                  </select>
                )}

                <input type="number" min="1" step="1"
                  value={row.quantity}
                  onChange={e => updatePurchaseRow(row.id, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                  style={{ fontSize: 13, textAlign: 'center' }}
                />

                <input type="number" min="0" step="0.01"
                  value={row.baseCost}
                  onChange={e => updatePurchaseRow(row.id, { baseCost: Number(e.target.value) || 0 })}
                  style={{ fontSize: 13, textAlign: 'right' }}
                  placeholder="0.00"
                />

                <div style={{ fontSize: 13, fontWeight: 500, textAlign: 'right' }}>
                  ${subtotal.toFixed(2)}
                </div>

                <button onClick={() => removePurchaseRow(row.id)}
                  style={{ width: 24, height: 24, background: 'transparent', border: 'none', color: 'var(--text-3)', fontSize: 16, cursor: 'pointer' }}>
                  ×
                </button>
              </div>
            )
          })}
        </div>

        {/* 添加行按钮 */}
        <button onClick={addPurchaseRow} style={{
          width: '100%', height: 32, marginBottom: 16,
          background: 'transparent', border: '1px dashed var(--border)', color: 'var(--text-2)', fontSize: 12,
        }}>
          + Add item
        </button>

        {/* 运费计算 */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16, padding: 12, background: 'var(--bg-input)', borderRadius: 'var(--radius-sm)' }}>
          <Field label="Domestic shipping (total)">
            <input type="number" min="0" step="0.01"
              value={domesticShippingTotal}
              onChange={e => setDomesticShippingTotal(e.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label="Intl shipping (total)">
            <input type="number" min="0" step="0.01"
              value={internationalShippingTotal}
              onChange={e => setInternationalShippingTotal(e.target.value)}
              placeholder="0.00"
            />
          </Field>
        </div>

        {/* 运费总结 */}
        {(() => {
          const totalQty = purchaseRows.reduce((sum, r) => sum + r.quantity, 0)
          const totalShipping = calculateTotalShipping()
          const shippingPerUnit = totalQty > 0 ? (totalShipping / totalQty).toFixed(2) : '0.00'

          return (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 12, padding: 10, background: 'var(--accent-dim)', borderRadius: 'var(--radius-sm)', fontSize: 12 }}>
              <div>
                <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Total items</div>
                <div style={{ fontWeight: 600, color: 'var(--text)' }}>{totalQty}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Total shipping</div>
                <div style={{ fontWeight: 600, color: 'var(--text)' }}>${totalShipping.toFixed(2)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-3)', marginBottom: 2 }}>Per unit</div>
                <div style={{ fontWeight: 600, color: 'var(--text)' }}>${shippingPerUnit}</div>
              </div>
            </div>
          )
        })()}

        {/* 备注和保存 */}
        <input type="text" placeholder="Note (optional)"
          value={purchaseNote}
          onChange={e => setPurchaseNote(e.target.value)}
          style={{ width: '100%', marginBottom: 8 }}
        />

        <button onClick={handleSavePurchase} style={{
          width: '100%', height: 40,
          background: 'var(--accent)', border: 'none', color: '#000', fontWeight: 600, fontSize: 14,
          borderRadius: 'var(--radius-sm)',
        }}>
          Save Purchase
        </button>
      </Section>

      <Section title="inventory & costs">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {variants.map(v => {
            const quantity = v.stock_quantity ?? 0
            const isEditing = editingVariantId === v.id
            const costPerUnit = calculateTotalCostPerUnit(v, quantity)
            const totalCost = calculateTotalCost(v)

            return (
              <div key={v.id} style={{
                display: 'flex', flexDirection: 'column', gap: 8,
                padding: '12px', background: 'var(--bg-raised)',
                border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
                  <ColorTag name={v.name} />
                  <span style={{ fontSize: 13, fontWeight: 500, flex: 1 }}>{v.name}</span>
                  {quantity <= 3 && <span style={{ fontSize: 12, color: 'var(--warn)' }}>low stock</span>}
                  {!isEditing && (
                    <button onClick={() => handleEditStart(v)} style={{
                      height: 24, padding: '0 8px',
                      background: 'transparent', border: 'none', color: 'var(--accent)',
                      fontSize: 12, cursor: 'pointer',
                    }}>
                      Edit
                    </button>
                  )}
                </div>

                {!isEditing ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, fontSize: 12 }}>
                    <div style={{ color: 'var(--text-3)' }}>
                      Base: <span style={{ color: 'var(--text)', fontWeight: 500 }}>${(v.base_cost_per_unit ?? v.cost_per_unit ?? 0).toFixed(2)}</span>
                    </div>
                    <div style={{ color: 'var(--text-3)' }}>
                      Domestic: <span style={{ color: 'var(--text)', fontWeight: 500 }}>${(v.domestic_shipping ?? 0).toFixed(2)}</span>
                    </div>
                    <div style={{ color: 'var(--text-3)' }}>
                      Intl: <span style={{ color: 'var(--text)', fontWeight: 500 }}>${(v.international_shipping ?? 0).toFixed(2)}</span>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                    <input type="number" min="0" step="0.01" placeholder="Base cost" value={editBaseCost}
                      onChange={e => setEditBaseCost(e.target.value)}
                    />
                    <input type="number" min="0" step="0.01" placeholder="Domestic" value={editDomesticShipping}
                      onChange={e => setEditDomesticShipping(e.target.value)}
                    />
                    <input type="number" min="0" step="0.01" placeholder="Intl" value={editInternationalShipping}
                      onChange={e => setEditInternationalShipping(e.target.value)}
                    />
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, fontSize: 12, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  <div style={{ color: 'var(--text-3)' }}>
                    Stock: <span style={{ color: 'var(--text)', fontWeight: 500 }}>{quantity}</span>
                  </div>
                  <div style={{ color: 'var(--text-3)' }}>
                    Cost/unit: <span style={{ color: 'var(--text)', fontWeight: 500 }}>${costPerUnit.toFixed(2)}</span>
                  </div>
                  <div style={{ color: 'var(--text-3)' }}>
                    Total: <span style={{ color: 'var(--text)', fontWeight: 500 }}>${totalCost.toFixed(2)}</span>
                  </div>
                </div>

                {isEditing && (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input type="number" min="0" step="1" placeholder="Stock qty" value={editQuantity}
                      onChange={e => setEditQuantity(e.target.value)}
                      style={{ flex: 1 }}
                    />
                    <button onClick={() => handleEditSave(v.id)} style={{
                      height: 28, padding: '0 12px',
                      background: 'var(--accent)', border: 'none', color: '#000', fontWeight: 600, fontSize: 12,
                    }}>
                      Save
                    </button>
                    <button onClick={() => setEditingVariantId(null)} style={{
                      height: 28, padding: '0 12px',
                      background: 'var(--bg-input)', border: '1px solid var(--border)', fontWeight: 600, fontSize: 12,
                    }}>
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Section>
    </div>
  )
}

// ── Settings Tab ──────────────────────────────────────────────

function SettingsTab({
  variants, setVariants, customers, setCustomers, showToast,
}: {
  variants: ProductVariant[]
  setVariants: Dispatch<SetStateAction<ProductVariant[]>>
  customers: Customer[]
  setCustomers: Dispatch<SetStateAction<Customer[]>>
  showToast: (type: 'success' | 'error', msg: string) => void
}) {
  const handleDeleteCustomer = async (id: string) => {
    try {
      await dbDeleteCustomer(id)
      setCustomers(customers.filter(c => c.id !== id))
    } catch { showToast('error', 'Failed to delete customer') }
  }

  return (
    <div className="slide-up" style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>

      {/* Customers */}
      <Section title="saved customers">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {customers.map(c => (
            <div key={c.id} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '8px 12px', background: 'var(--bg-raised)',
              border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
              fontSize: 14,
            }}>
              <span style={{ flex: 1 }}>{c.name}</span>
              {c.country && <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{c.country}</span>}
              <button onClick={() => handleDeleteCustomer(c.id)} style={{
                height: 24, padding: '0 8px',
                background: 'transparent', border: 'none', color: 'var(--text-3)',
                fontSize: 16,
              }}>
                ×
              </button>
            </div>
          ))}
        </div>
      </Section>

      {/* Supabase info */}
      <Section title="database">
        <div style={{
          background: 'var(--bg-raised)', border: '1px solid var(--border)',
          borderRadius: 'var(--radius)', padding: 16, fontSize: 13,
          color: 'var(--text-2)', lineHeight: 1.7,
        }}>
          <p style={{ marginBottom: 8 }}>
            Data persists via <strong style={{ color: 'var(--text)' }}>Supabase</strong>.
            Set <code style={{ background: 'var(--bg-input)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
            <code style={{ background: 'var(--bg-input)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> in your{' '}
            <code style={{ background: 'var(--bg-input)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>.env.local</code>.
          </p>
          <p>For a fresh database, run <code style={{ background: 'var(--bg-input)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>schema.sql</code>. For an existing database, run <code style={{ background: 'var(--bg-input)', padding: '1px 5px', borderRadius: 4, fontSize: 12 }}>migration.sql</code>.</p>
        </div>
      </Section>
    </div>
  )
}

// ── Shared sub-components ─────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{
      background: 'var(--bg-surface)', border: '1px solid var(--border)',
      borderRadius: 'var(--radius)', padding: '16px',
    }}>
      <div style={{
        fontSize: 11, fontWeight: 600, color: 'var(--text-3)',
        textTransform: 'uppercase', letterSpacing: '0.1em',
        marginBottom: 12,
      }}>
        {title}
      </div>
      {children}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label style={{ fontSize: 12, color: 'var(--text-2)' }}>{label}</label>
      {children}
    </div>
  )
}
