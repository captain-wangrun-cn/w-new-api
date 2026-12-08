import type { FundSummary } from '../types'
import { formatCNY } from './format'
import { selectFundPositionSummary } from './fund-position'

export function summarizeFundOverview(summary: FundSummary) {
  const position = selectFundPositionSummary(summary)
  return {
    position,
    recentMonths: summary.monthly.slice(-6),
    workingCapital: [
      { kind: 'profit_withdraw', amount: formatCNY(summary.withdrawn) },
      { kind: 'upstream_recharge', amount: formatCNY(summary.upstream_spent) },
      { kind: 'adjustment', amount: formatCNY(summary.adjustment) },
    ],
  }
}
