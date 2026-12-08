import { describe, expect, it } from 'vitest'

import { summarizeFundOverview } from '../lib/fund-overview'
import type { FundSummary } from '../types'

const summary: FundSummary = {
  income: { total: 1000, by_provider: [] },
  consumed_usd: 20,
  refunded_usd: 0,
  net_consumed_usd: 20,
  cost_mode: 'unit_price',
  cost_unit_price: 2,
  cost_ratio: 100,
  cost_total: 40,
  cost_by_model: [],
  realized_profit: 960,
  user_remaining_usd: 100,
  future_cost: 200,
  extra_income: 0,
  withdrawn: 100,
  upstream_spent: 400,
  adjustment: -10,
  book_balance: 490,
  available_profit: 660,
  reserved_principal: -170,
  monthly: Array.from({ length: 8 }, (_, index) => ({
    month: `2026-${String(index + 1).padStart(2, '0')}`,
    income: index * 100,
    consumed_usd: index + 1,
    cost: index * 20,
    profit: index * 80,
  })),
}

describe('fund overview summary', () => {
  it('shows six recent months and keeps the ledger cash movements separate', () => {
    const overview = summarizeFundOverview(summary)

    expect(overview.recentMonths).toHaveLength(6)
    expect(overview.recentMonths[0]?.month).toBe('2026-03')
    expect(overview.workingCapital.map((item) => item.kind)).toEqual([
      'profit_withdraw',
      'upstream_recharge',
      'adjustment',
    ])
  })
})
