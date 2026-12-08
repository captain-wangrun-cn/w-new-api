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
import { Crown, Medal, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { UserAvatar } from '@/components/user-avatar'
import {
  formatLeaderboardValue,
  getLeaderboardTier,
  leaderboardValueUnitKey,
  pickLeaderboardValue,
} from '@/features/dashboard/lib/leaderboard'
import type {
  UserLeaderboardEntry,
  UserLeaderboardMetric,
} from '@/features/dashboard/types'
import { GrowthText } from '@/features/rankings/components/growth-text'
import { formatShare } from '@/features/rankings/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

interface LeaderboardPodiumProps {
  entries: UserLeaderboardEntry[]
  metric: UserLeaderboardMetric
}

const RANK_STYLES: Record<
  number,
  {
    cardClassName: string
    ringClassName: string
    badgeClassName: string
    orderClassName: string
  }
> = {
  1: {
    cardClassName:
      'border-amber-400/60 bg-gradient-to-b from-amber-500/12 via-amber-500/4 to-card shadow-sm md:-translate-y-2',
    ringClassName: 'ring-2 ring-amber-400 ring-offset-2 ring-offset-background',
    badgeClassName:
      'bg-amber-500 text-white border-amber-400 shadow-xs shadow-amber-500/30',
    orderClassName: 'order-1 md:order-2',
  },
  2: {
    cardClassName:
      'border-slate-400/50 bg-gradient-to-b from-slate-400/12 via-slate-400/4 to-card',
    ringClassName: 'ring-2 ring-slate-400 ring-offset-2 ring-offset-background',
    badgeClassName: 'bg-slate-500 text-white border-slate-400',
    orderClassName: 'order-2 md:order-1',
  },
  3: {
    cardClassName:
      'border-orange-400/50 bg-gradient-to-b from-orange-500/12 via-orange-500/4 to-card',
    ringClassName:
      'ring-2 ring-orange-400 ring-offset-2 ring-offset-background',
    badgeClassName: 'bg-orange-500 text-white border-orange-400',
    orderClassName: 'order-3 md:order-3',
  },
}

function RankDeltaBadge(props: { entry: UserLeaderboardEntry }) {
  const { t } = useTranslation()
  if (props.entry.is_new) {
    return (
      <Badge
        variant='outline'
        className='border-emerald-500/40 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300'
      >
        <Sparkles className='size-2.5' aria-hidden='true' />
        {t('NEW')}
      </Badge>
    )
  }
  const delta = props.entry.rank_delta
  if (delta == null || delta === 0) return null
  const isUp = delta > 0
  return (
    <span
      className={cn(
        'font-mono text-xs font-medium tabular-nums',
        isUp
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-rose-600 dark:text-rose-400'
      )}
    >
      {isUp ? `↑${delta}` : `↓${Math.abs(delta)}`}
    </span>
  )
}

export function LeaderboardPodium(props: LeaderboardPodiumProps) {
  const { t } = useTranslation()
  const topThree = props.entries.slice(0, 3)

  if (topThree.length === 0) return null

  return (
    <div className='grid grid-cols-1 gap-3 pt-1 md:grid-cols-3 md:items-end'>
      {topThree.map((entry) => {
        const style = RANK_STYLES[entry.rank] ?? RANK_STYLES[3]
        const tier = getLeaderboardTier(entry.total_tokens)
        const isFirst = entry.rank === 1
        const entryValue = pickLeaderboardValue(props.metric, {
          tokens: entry.total_tokens,
          quota: entry.total_quota,
          invite: entry.invite_quota,
        })

        return (
          <div
            key={entry.rank}
            className={cn(
              'relative flex flex-col items-center rounded-xl border p-4 text-center transition-colors sm:p-5',
              style.cardClassName,
              style.orderClassName,
              entry.is_self && 'ring-primary/50 ring-2'
            )}
          >
            <div className='flex w-full items-center justify-between gap-2'>
              <Badge
                className={cn(
                  'gap-1 font-mono text-xs font-semibold',
                  style.badgeClassName
                )}
              >
                {isFirst ? (
                  <Crown className='size-3' aria-hidden='true' />
                ) : (
                  <Medal className='size-3' aria-hidden='true' />
                )}
                #{entry.rank}
              </Badge>
              <div className='flex items-center gap-1.5'>
                <RankDeltaBadge entry={entry} />
                {entry.is_self && (
                  <Badge variant='default' className='px-1.5 text-[10px]'>
                    {t('You')}
                  </Badge>
                )}
              </div>
            </div>

            <div className='mt-3'>
              <UserAvatar
                avatar={entry.avatar}
                name={entry.display_name}
                size='lg'
                className={cn(
                  isFirst ? 'size-16' : 'size-14',
                  style.ringClassName
                )}
              />
            </div>

            <div className='mt-3 flex max-w-full items-center justify-center gap-1.5'>
              <span className='truncate text-sm font-semibold sm:text-base'>
                {entry.display_name}
              </span>
            </div>

            <div className='mt-1.5 flex flex-wrap items-center justify-center gap-1.5'>
              <Badge
                variant='outline'
                className={cn('text-[11px]', tier.badgeClassName)}
              >
                {t(tier.labelKey)}
              </Badge>
            </div>

            <div className='mt-3'>
              <div className='font-mono text-xl font-bold tracking-tight tabular-nums sm:text-2xl'>
                {formatLeaderboardValue(entryValue, props.metric)}
              </div>
              <div className='text-muted-foreground mt-0.5 flex items-center justify-center gap-2 text-xs'>
                <span>{t(leaderboardValueUnitKey(props.metric))}</span>
                <span>·</span>
                <span className='font-mono tabular-nums'>
                  {formatShare(entry.share)}
                </span>
                {entry.growth_pct !== 0 && (
                  <>
                    <span>·</span>
                    <GrowthText value={entry.growth_pct} className='text-xs' />
                  </>
                )}
              </div>
            </div>

            {entry.top_model && (
              <div className='bg-muted/60 text-muted-foreground mt-3 flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs'>
                <span className='shrink-0'>
                  {getLobeIcon(entry.top_model_vendor_icon, 14)}
                </span>
                <span className='truncate font-mono text-[11px]'>
                  {entry.top_model}
                </span>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
