import { describe, expect, it } from 'vitest'

import { selectFundPositionSummary } from '../lib/fund-position'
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
  adjustment: 0,
  book_balance: 500,
  available_profit: 660,
  reserved_principal: -160,
  monthly: [
    { month: '2026-09', income: 10, consumed_usd: 1, cost: 2, profit: 8 },
    { month: '2026-10', income: 30, consumed_usd: 2, cost: 4, profit: 26 },
  ],
}

describe('fund position summary', () => {
  it('uses the latest monthly close and does not draw a reserve track for negative principal', () => {
    const position = selectFundPositionSummary(summary)

    expect(position.latestMonth).toEqual(summary.monthly[1])
    expect(position.reserveTrackAvailable).toBe(false)
    expect(position.reserveRatio).toBeNull()
  })

  it('clamps the reserve track ratio to the book balance', () => {
    const position = selectFundPositionSummary({
      ...summary,
      book_balance: 500,
      reserved_principal: 750,
      available_profit: 0,
    })

    expect(position.reserveTrackAvailable).toBe(true)
    expect(position.reserveRatio).toBe(100)
  })
})
