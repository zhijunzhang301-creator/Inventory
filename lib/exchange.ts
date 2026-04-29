import type { Currency } from '@/types'

// Cache rates for 1 hour to avoid hitting API limits
let rateCache: { rates: Record<string, number>; fetchedAt: number } | null = null
const CACHE_TTL = 60 * 60 * 1000 // 1 hour

export async function getExchangeRates(): Promise<Record<string, number>> {
  const now = Date.now()
  if (rateCache && now - rateCache.fetchedAt < CACHE_TTL) {
    return rateCache.rates
  }

  const apiKey = process.env.NEXT_PUBLIC_EXCHANGE_API_KEY
  if (!apiKey || apiKey === 'your-exchange-api-key-here') {
    // Fallback hardcoded rates if no API key set
    return {
      USD: 1, CAD: 1.37, CNY: 7.24, GBP: 0.79,
      EUR: 0.92, AUD: 1.54, JPY: 156.5,
    }
  }

  try {
    const res = await fetch(
      `https://v6.exchangerate-api.com/v6/${apiKey}/latest/USD`
    )
    const data = await res.json()
    if (data.result === 'success') {
      rateCache = { rates: data.conversion_rates, fetchedAt: now }
      return data.conversion_rates
    }
  } catch {
    // silently use fallback
  }

  return { USD: 1, CAD: 1.37, CNY: 7.24, GBP: 0.79, EUR: 0.92, AUD: 1.54, JPY: 156.5 }
}

export async function convertToUSD(amount: number, from: Currency): Promise<{ usd: number; rate: number }> {
  if (from === 'USD') return { usd: amount, rate: 1 }
  const rates = await getExchangeRates()
  const rate = rates[from] ?? 1
  return { usd: Number((amount / rate).toFixed(2)), rate }
}

export function formatCurrency(amount: number, currency: Currency): string {
  const symbols: Record<Currency, string> = {
    USD: '$', CAD: 'C$', CNY: '¥', GBP: '£', EUR: '€', AUD: 'A$', JPY: '¥',
  }
  const decimals = currency === 'JPY' ? 0 : 2
  return `${symbols[currency]}${amount.toFixed(decimals)}`
}

export async function convertFromUSD(amount: number, to: Currency): Promise<{ converted: number; rate: number }> {
  if (to === 'USD') return { converted: amount, rate: 1 }
  const rates = await getExchangeRates()
  const rate = rates[to] ?? 1
  return { converted: Number((amount * rate).toFixed(2)), rate }
}

export function formatUSD(amount: number): string {
  return `$${amount.toFixed(2)}`
}
