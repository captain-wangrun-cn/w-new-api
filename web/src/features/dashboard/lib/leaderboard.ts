/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { getDashboardChartColors } from '@/features/dashboard/lib/charts'
import type {
  UserLeaderboardMetric,
  UserLeaderboardPeriod,
  UserLeaderboardTrendSeries,
} from '@/features/dashboard/types'
import { formatTokens } from '@/features/rankings/lib/format'
import { formatQuota } from '@/lib/format'

export const USER_LEADERBOARD_PERIOD_OPTIONS: ReadonlyArray<{
  value: UserLeaderboardPeriod
  labelKey: string
}> = [
  { value: 'day', labelKey: 'Today' },
  { value: 'week', labelKey: '7 Days' },
  { value: 'month', labelKey: '30 Days' },
  { value: 'all', labelKey: 'All Time' },
]

export const USER_LEADERBOARD_METRIC_OPTIONS: ReadonlyArray<{
  value: UserLeaderboardMetric
  labelKey: string
}> = [
  { value: 'tokens', labelKey: 'By Tokens' },
  { value: 'amount', labelKey: 'By Amount' },
  { value: 'invite', labelKey: 'By Referral Income' },
]

/** i18n key for the header label describing how the board is ranked. */
export function leaderboardRankingLabelKey(
  metric: UserLeaderboardMetric
): string {
  if (metric === 'amount') return 'Ranked by Amount Spent'
  if (metric === 'invite') return 'Ranked by Referral Income'
  return 'Ranked by Token Consumption'
}

/** Pick the ranking value for a row under the active metric. */
export function pickLeaderboardValue(
  metric: UserLeaderboardMetric,
  values: { tokens: number; quota: number; invite: number }
): number {
  if (metric === 'amount') return values.quota
  if (metric === 'invite') return values.invite
  return values.tokens
}

/** Display a leaderboard value in the active metric's unit. */
export function formatLeaderboardValue(
  value: number,
  metric: UserLeaderboardMetric
): string {
  return metric === 'tokens' ? formatTokens(value) : formatQuota(value)
}

/** i18n key for the unit suffix that follows a leaderboard value. */
export function leaderboardValueUnitKey(metric: UserLeaderboardMetric): string {
  if (metric === 'tokens') return 'tokens'
  if (metric === 'invite') return 'Referral Income'
  return 'Amount'
}

/** Whether the metric can be sliced by period. Referral income is lifetime-only. */
export function leaderboardMetricSupportsPeriod(
  metric: UserLeaderboardMetric
): boolean {
  return metric !== 'invite'
}

export type LeaderboardTierId =
  | 'mythic'
  | 'diamond'
  | 'platinum'
  | 'gold'
  | 'silver'
  | 'bronze'

export interface LeaderboardTier {
  id: LeaderboardTierId
  labelKey: string
  minTokens: number
  badgeClassName: string
}

const LEADERBOARD_TIERS: readonly LeaderboardTier[] = [
  {
    id: 'mythic',
    labelKey: 'Mythic',
    minTokens: 1_000_000_000,
    badgeClassName:
      'border-rose-400/50 bg-gradient-to-r from-amber-500/15 via-rose-500/15 to-fuchsia-500/15 text-rose-700 dark:text-rose-300',
  },
  {
    id: 'diamond',
    labelKey: 'Diamond',
    minTokens: 100_000_000,
    badgeClassName:
      'border-cyan-400/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  },
  {
    id: 'platinum',
    labelKey: 'Platinum',
    minTokens: 10_000_000,
    badgeClassName:
      'border-violet-400/50 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
  {
    id: 'gold',
    labelKey: 'Gold',
    minTokens: 1_000_000,
    badgeClassName:
      'border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  {
    id: 'silver',
    labelKey: 'Silver',
    minTokens: 100_000,
    badgeClassName:
      'border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-300',
  },
  {
    id: 'bronze',
    labelKey: 'Bronze',
    minTokens: 0,
    badgeClassName:
      'border-orange-400/40 bg-orange-500/10 text-orange-700 dark:text-orange-300',
  },
]

export function getLeaderboardTier(totalTokens: number): LeaderboardTier {
  for (const tier of LEADERBOARD_TIERS) {
    if (totalTokens >= tier.minTokens) {
      return tier
    }
  }
  return LEADERBOARD_TIERS.at(-1) as LeaderboardTier
}

export interface LeaderboardTrendSpecOptions {
  locale?: string
  period?: UserLeaderboardPeriod
  metric?: UserLeaderboardMetric
}

function formatTrendTime(
  point: UserLeaderboardTrendSeries['points'][number],
  options?: LeaderboardTrendSpecOptions
): string {
  const date = new Date(point.ts)
  if (Number.isNaN(date.getTime())) return point.label
  if (options?.period === 'day') {
    return new Intl.DateTimeFormat(options.locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
  }
  return new Intl.DateTimeFormat(options?.locale, {
    month: 'short',
    day: 'numeric',
  }).format(date)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildUserLeaderboardTrendSpec(
  trend: UserLeaderboardTrendSeries,
  totalValue: number,
  t: (key: string) => string,
  options?: LeaderboardTrendSpecOptions
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Record<string, any> | null {
  if (!trend.points || trend.points.length === 0 || trend.users.length === 0) {
    return null
  }
  const metric = options?.metric ?? 'tokens'
  const isAmount = metric === 'amount'
  const unitKey = leaderboardValueUnitKey(metric)
  const formatValue = (value: number) => formatLeaderboardValue(value, metric)

  const palette = getDashboardChartColors(trend.users.length)
  const colorMap: Record<string, string> = {}
  trend.users.forEach((user, idx) => {
    colorMap[user] = palette[idx % palette.length]
  })

  const values = trend.points.map((pt) => ({
    Time: formatTrendTime(pt, options),
    User: pt.display_name,
    Value: isAmount ? pt.quota : pt.tokens,
  }))

  return {
    type: 'area',
    data: [{ id: 'leaderboardTrendData', values }],
    xField: 'Time',
    yField: 'Value',
    seriesField: 'User',
    stack: false,
    title: {
      visible: true,
      text: isAmount ? t('Top Users Amount Trend') : t('Top Users Token Trend'),
      subtext: `${t('Total:')} ${formatValue(totalValue)} ${t(unitKey)}`,
    },
    legends: { visible: true, selectMode: 'single' },
    axes: [
      { orient: 'bottom', type: 'band' },
      {
        orient: 'left',
        type: 'linear',
        label: {
          formatMethod: (value: number) => formatValue(value),
        },
      },
    ],
    tooltip: {
      mark: {
        content: [
          {
            key: (datum: Record<string, unknown>) => String(datum?.User ?? ''),
            value: (datum: Record<string, unknown>) =>
              `${formatValue(Number(datum?.Value) || 0)} ${t(unitKey)}`,
          },
        ],
      },
      dimension: {
        content: [
          {
            key: (datum: Record<string, unknown>) => String(datum?.User ?? ''),
            value: (datum: Record<string, unknown>) =>
              Number(datum?.Value) || 0,
          },
        ],
        updateContent: (
          array: Array<{ key: string; value: string | number }>
        ) => {
          array.sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0))
          let sum = 0
          for (const item of array) {
            const v = Number(item.value) || 0
            sum += v
            item.value = `${formatValue(v)} ${t(unitKey)}`
          }
          array.unshift({
            key: t('Total:'),
            value: `${formatValue(sum)} ${t(unitKey)}`,
          })
          return array
        },
      },
    },
    area: {
      style: {
        fillOpacity: 0.14,
        curveType: 'monotone',
      },
    },
    line: {
      style: {
        lineWidth: 2,
        curveType: 'monotone',
      },
    },
    point: { visible: false },
    color: { specified: colorMap },
    background: { fill: 'transparent' },
    animation: true,
  }
}
