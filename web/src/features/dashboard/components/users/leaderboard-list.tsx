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
import { Sparkles, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { IconBadge } from '@/components/ui/icon-badge'
import { UserAvatar } from '@/components/user-avatar'
import {
  formatLeaderboardValue,
  getLeaderboardTier,
  leaderboardRankingLabelKey,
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

interface LeaderboardListProps {
  entries: UserLeaderboardEntry[]
  metric: UserLeaderboardMetric
}

function RowRankDelta(props: { entry: UserLeaderboardEntry }) {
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
  if (delta == null || delta === 0) {
    return (
      <span className='text-muted-foreground/50 font-mono text-[11px] tabular-nums'>
        -
      </span>
    )
  }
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

export function LeaderboardList(props: LeaderboardListProps) {
  const { t } = useTranslation()
  const rows = props.entries.slice(3)

  if (rows.length === 0) return null

  return (
    <div className='overflow-hidden rounded-xl border'>
      <div className='flex items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-5 sm:py-3'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='info' size='sm'>
            <Users />
          </IconBadge>
          <div className='text-sm font-semibold'>
            {t('Top {{count}} Leaderboard', { count: props.entries.length })}
          </div>
        </div>
        <span className='text-muted-foreground text-xs'>
          {t(leaderboardRankingLabelKey(props.metric))}
        </span>
      </div>

      <ul className='divide-border/60 divide-y'>
        {rows.map((entry) => {
          const tier = getLeaderboardTier(entry.total_tokens)
          const entryValue = pickLeaderboardValue(props.metric, {
            tokens: entry.total_tokens,
            quota: entry.total_quota,
            invite: entry.invite_quota,
          })
          return (
            <li
              key={entry.rank}
              className={cn(
                'flex items-center gap-2.5 px-3 py-2.5 transition-colors sm:gap-3.5 sm:px-5 sm:py-3',
                entry.is_self ? 'bg-primary/5' : 'hover:bg-muted/40'
              )}
            >
              <div className='flex w-12 shrink-0 items-center justify-between gap-1 sm:w-16'>
                <span className='text-muted-foreground font-mono text-xs font-semibold tabular-nums sm:text-sm'>
                  #{entry.rank}
                </span>
                <RowRankDelta entry={entry} />
              </div>

              <UserAvatar
                avatar={entry.avatar}
                name={entry.display_name}
                size='sm'
                className='shrink-0'
              />

              <div className='min-w-0 flex-1'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  <span className='truncate text-sm font-medium'>
                    {entry.display_name}
                  </span>
                  <Badge
                    variant='outline'
                    className={cn('text-[10px]', tier.badgeClassName)}
                  >
                    {t(tier.labelKey)}
                  </Badge>
                  {entry.is_self && (
                    <Badge variant='default' className='px-1.5 text-[10px]'>
                      {t('You')}
                    </Badge>
                  )}
                </div>

                {entry.top_model && (
                  <div className='text-muted-foreground mt-0.5 flex items-center gap-1 text-xs'>
                    <span className='shrink-0'>
                      {getLobeIcon(entry.top_model_vendor_icon, 13)}
                    </span>
                    <span className='truncate font-mono text-[11px]'>
                      {entry.top_model}
                    </span>
                  </div>
                )}
              </div>

              <div className='shrink-0 text-right'>
                <div className='font-mono text-sm font-semibold tabular-nums'>
                  {formatLeaderboardValue(entryValue, props.metric)}{' '}
                  <span className='text-muted-foreground/80 hidden text-xs font-normal sm:inline'>
                    {t(leaderboardValueUnitKey(props.metric))}
                  </span>
                </div>
                <div className='text-muted-foreground flex items-center justify-end gap-1.5 text-[11px]'>
                  <span className='font-mono tabular-nums'>
                    {formatShare(entry.share)}
                  </span>
                  {entry.growth_pct !== 0 && (
                    <GrowthText
                      value={entry.growth_pct}
                      className='text-[11px]'
                    />
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
