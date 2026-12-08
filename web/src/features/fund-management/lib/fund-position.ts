import type { FundSummary } from '../types'

export const FUND_POSITION_QUERY_KEY = ['fund-summary'] as const

export function selectFundPositionSummary(summary: FundSummary) {
  const latestMonth = summary.monthly.at(-1)
  const reserveTrackAvailable =
    summary.book_balance > 0 &&
    summary.reserved_principal >= 0 &&
    summary.available_profit >= 0
  return {
    latestMonth,
    reserveTrackAvailable,
    reserveRatio: reserveTrackAvailable
      ? Math.min(
          100,
          Math.max(0, (summary.reserved_principal / summary.book_balance) * 100)
        )
      : null,
  }
}
