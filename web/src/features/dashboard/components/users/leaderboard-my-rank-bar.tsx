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
import { ArrowUpRight, Flame, Trophy } from 'lucide-react'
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
  UserLeaderboardMetric,
  UserLeaderboardSelf,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

interface LeaderboardMyRankBarProps {
  me?: UserLeaderboardSelf
  totalParticipants: number
  metric: UserLeaderboardMetric
}

export function LeaderboardMyRankBar(props: LeaderboardMyRankBarProps) {
  const { t, i18n } = useTranslation()
  const me = props.me
  if (!me) return null

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const tier = getLeaderboardTier(me.total_tokens)
  const myValue = pickLeaderboardValue(props.metric, {
    tokens: me.total_tokens,
    quota: me.total_quota,
    invite: me.invite_quota,
  })
  const valueToNext = pickLeaderboardValue(props.metric, {
    tokens: me.tokens_to_next,
    quota: me.quota_to_next,
    invite: me.invite_to_next,
  })
  const unitLabel = t(leaderboardValueUnitKey(props.metric))

  return (
    <div className='bg-background/95 supports-[backdrop-filter]:bg-background/85 sticky bottom-2 z-20 rounded-xl border shadow-md backdrop-blur'>
      <div className='flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3'>
        <div className='flex min-w-0 items-center gap-3'>
          <div className='bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-bold tabular-nums'>
            {me.is_ranked ? (
              `#${me.rank}`
            ) : (
              <Trophy className='size-4' aria-hidden='true' />
            )}
          </div>

          <UserAvatar
            avatar={me.avatar}
            name={me.display_name}
            size='sm'
            className='hidden shrink-0 sm:flex'
          />

          <div className='min-w-0 flex-1'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <span className='truncate text-sm font-semibold'>
                {t('My Ranking')}
              </span>
              <Badge
                variant='outline'
                className={cn('text-[11px]', tier.badgeClassName)}
              >
                {t(tier.labelKey)}
              </Badge>
            </div>

            <div className='text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs'>
              <span className='text-foreground font-mono font-semibold tabular-nums'>
                {formatLeaderboardValue(myValue, props.metric)} {unitLabel}
              </span>
              {me.is_ranked && props.totalParticipants > 1 && (
                <>
                  <span>·</span>
                  <span>
                    {t('Ahead of {{percent}}% of users', {
                      percent: formatNumber(me.beat_percent, locale),
                    })}
                  </span>
                </>
              )}
              {me.is_ranked && me.rank === 1 && (
                <>
                  <span>·</span>
                  <span className='inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400'>
                    <Flame className='size-3.5' aria-hidden='true' />
                    {t('Current #1 Leader')}
                  </span>
                </>
              )}
              {me.is_ranked && me.next_rank > 0 && valueToNext > 0 && (
                <>
                  <span>·</span>
                  <span className='text-primary inline-flex items-center gap-0.5 font-medium'>
                    <ArrowUpRight className='size-3.5' aria-hidden='true' />
                    {props.metric === 'tokens'
                      ? t('{{tokens}} more tokens to overtake #{{rank}}', {
                          tokens: formatLeaderboardValue(
                            valueToNext,
                            props.metric
                          ),
                          rank: me.next_rank,
                        })
                      : t('{{amount}} more to overtake #{{rank}}', {
                          amount: formatLeaderboardValue(
                            valueToNext,
                            props.metric
                          ),
                          rank: me.next_rank,
                        })}
                  </span>
                </>
              )}
              {!me.is_ranked && (
                <>
                  <span>·</span>
                  <span>
                    {t(
                      'Make API calls to enter the leaderboard in this period'
                    )}
                  </span>
                </>
              )}
            </div>

            {(me.streak_days > 0 ||
              me.active_days > 0 ||
              me.best_day_value > 0) && (
              <div className='mt-1.5 flex flex-wrap items-center gap-1.5'>
                {me.streak_days > 0 && (
                  <Badge variant='secondary' className='gap-1 text-[10px]'>
                    <Flame
                      className='size-3 text-amber-500'
                      aria-hidden='true'
                    />
                    {t('{{days}}-day streak', { days: me.streak_days })}
                  </Badge>
                )}
                {me.active_days > 0 && (
                  <Badge variant='secondary' className='text-[10px]'>
                    {t('{{days}} active days', { days: me.active_days })}
                  </Badge>
                )}
                {me.best_day_value > 0 && props.metric !== 'invite' && (
                  <Badge variant='secondary' className='text-[10px]'>
                    {t('Personal best: {{value}} in a day', {
                      value: formatLeaderboardValue(
                        me.best_day_value,
                        props.metric
                      ),
                    })}
                  </Badge>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
