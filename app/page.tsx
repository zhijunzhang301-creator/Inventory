import { getTransactions, getCustomers, getVariants } from '@/lib/db'
import { FlowLedgerApp } from '@/components/FlowLedgerApp'
import type { Customer, ProductVariant, TransactionWithItems } from '@/types'

export const dynamic = 'force-dynamic'

export default async function Home() {
  let transactions: TransactionWithItems[] = []
  let customers: Customer[] = []
  let variants: ProductVariant[] = []
  let dbError = false

  try {
    ;[transactions, customers, variants] = await Promise.all([
      getTransactions(),
      getCustomers(),
      getVariants(),
    ])
  } catch {
    dbError = true
  }

  return (
    <FlowLedgerApp
      initialTransactions={transactions}
      initialCustomers={customers}
      initialVariants={variants}
      dbError={dbError}
    />
  )
}
