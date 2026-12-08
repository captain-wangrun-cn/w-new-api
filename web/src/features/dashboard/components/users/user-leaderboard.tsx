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
import { useQuery } from '@tanstack/react-query'
import { VChart } from '@visactor/react-vchart'
import { Flame, Loader2, TrendingUp, Trophy, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTheme } from '@/context/theme-provider'
import { getUserLeaderboard } from '@/features/dashboard/api'
import {
  buildUserLeaderboardTrendSpec,
  formatLeaderboardValue,
  leaderboardMetricSupportsPeriod,
  leaderboardValueUnitKey,
  pickLeaderboardValue,
  USER_LEADERBOARD_METRIC_OPTIONS,
  USER_LEADERBOARD_PERIOD_OPTIONS,
} from '@/features/dashboard/lib/leaderboard'
import type {
  UserLeaderboardMetric,
  UserLeaderboardPeriod,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { VCHART_OPTION } from '@/lib/vchart'

import { LeaderboardList } from './leaderboard-list'
import { LeaderboardMyRankBar } from './leaderboard-my-rank-bar'
import { LeaderboardPodium } from './leaderboard-podium'

let leaderboardThemeManagerPromise: Promise<
  (typeof import('@visactor/vchart'))['ThemeManager']
> | null = null

function LeaderboardSkeleton() {
  return (
    <div className='space-y-4'>
      <div className='grid grid-cols-1 gap-3 md:grid-cols-3'>
        {['p1', 'p2', 'p3'].map((key) => (
          <Skeleton key={key} className='h-56 w-full rounded-xl' />
        ))}
      </div>
      <Skeleton className='h-72 w-full rounded-xl' />
    </div>
  )
}

export function UserLeaderboard() {
  const { t, i18n } = useTranslation()
  const { resolvedTheme } = useTheme()
  const [period, setPeriod] = useState<UserLeaderboardPeriod>('week')
  const [metric, setMetric] = useState<UserLeaderboardMetric>('tokens')
  const [themeReady, setThemeReady] = useState(false)

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  useEffect(() => {
    let active = true
    const updateTheme = async () => {
      setThemeReady(false)
      if (!leaderboardThemeManagerPromise) {
        leaderboardThemeManagerPromise = import('@visactor/vchart').then(
          (m) => m.ThemeManager
        )
      }
      const ThemeManager = await leaderboardThemeManagerPromise
      ThemeManager.setCurrentTheme(resolvedTheme === 'dark' ? 'dark' : 'light')
      if (active) setThemeReady(true)
    }
    void updateTheme()
    return () => {
      active = false
    }
  }, [resolvedTheme])

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['dashboard', 'user-leaderboard', period, metric],
    queryFn: async () =>
      requireServerSuccess(await getUserLeaderboard(period, metric)),
    select: (res) => res.data,
    staleTime: 60_000,
  })

  const totalValue = pickLeaderboardValue(metric, {
    tokens: data?.total_tokens ?? 0,
    quota: data?.total_quota ?? 0,
    invite: data?.total_invite_quota ?? 0,
  })
  const supportsPeriod = leaderboardMetricSupportsPeriod(metric)

  const trendSpec = useMemo(() => {
    if (!supportsPeriod) return null
    if (!data?.trend || data.trend.points.length === 0) return null
    return buildUserLeaderboardTrendSpec(data.trend, totalValue, t, {
      locale,
      period,
      metric,
    })
  }, [data, t, locale, period, metric, totalValue, supportsPeriod])

  const emptyDescription = () => {
    if (metric === 'invite') {
      return t(
        'Invite friends to earn referral income and enter the leaderboard.'
      )
    }
    if (data && !data.data_export_enabled) {
      return t(
        'Dashboard data export is currently disabled by the administrator.'
      )
    }
    return t(
      'Token usage rankings will appear here once users start making API calls.'
    )
  }

  const renderBody = () => {
    if (isLoading) {
      return <LeaderboardSkeleton />
    }
    if (isError) {
      return (
        <ErrorState
          title={t('Failed to load leaderboard')}
          description={
            error instanceof Error ? error.message : t('Please try again later')
          }
          onRetry={() => void refetch()}
        />
      )
    }
    if (!data || data.entries.length === 0) {
      return (
        <>
          <EmptyState
            bordered
            icon={Trophy}
            title={t(
              metric === 'invite'
                ? 'No referral income yet'
                : 'No leaderboard data yet'
            )}
            description={emptyDescription()}
          />
          {data && (
            <LeaderboardMyRankBar
              me={data.me}
              totalParticipants={data.total_participants}
              metric={metric}
            />
          )}
        </>
      )
    }

    return (
      <>
        <LeaderboardPodium entries={data.entries} metric={metric} />
        <LeaderboardList entries={data.entries} metric={metric} />

        {trendSpec && supportsPeriod && (
          <div className='overflow-hidden rounded-xl border'>
            <div className='flex items-center gap-2 border-b px-3 py-2.5 sm:px-5 sm:py-3'>
              <IconBadge tone='info' size='sm'>
                <TrendingUp />
              </IconBadge>
              <div className='text-sm font-semibold'>
                {t(
                  metric === 'amount'
                    ? 'Top Users Amount Trend'
                    : 'Top Users Token Trend'
                )}
              </div>
            </div>
            <div className='h-[300px] p-1.5 sm:h-96 sm:p-2'>
              {themeReady ? (
                <VChart
                  key={`leaderboard-trend-${period}-${metric}-${resolvedTheme}`}
                  spec={{
                    ...trendSpec,
                    theme: resolvedTheme === 'dark' ? 'dark' : 'light',
                    background: 'transparent',
                  }}
                  option={VCHART_OPTION}
                />
              ) : (
                <Skeleton className='h-full w-full' />
              )}
            </div>
          </div>
        )}

        <LeaderboardMyRankBar
          me={data.me}
          totalParticipants={data.total_participants}
          metric={metric}
        />
      </>
    )
  }

  return (
    <div className='space-y-4 pb-2'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-2'>
          {supportsPeriod && (
            <Tabs
              value={period}
              onValueChange={(value) =>
                setPeriod(value as UserLeaderboardPeriod)
              }
            >
              <TabsList>
                {USER_LEADERBOARD_PERIOD_OPTIONS.map((opt) => (
                  <TabsTrigger
                    key={opt.value}
                    value={opt.value}
                    className='px-2.5 text-xs'
                  >
                    {t(opt.labelKey)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
          <Tabs
            value={metric}
            onValueChange={(value) => setMetric(value as UserLeaderboardMetric)}
          >
            <TabsList>
              {USER_LEADERBOARD_METRIC_OPTIONS.map((opt) => (
                <TabsTrigger
                  key={opt.value}
                  value={opt.value}
                  className='px-2.5 text-xs'
                >
                  {t(opt.labelKey)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {isFetching && (
            <Loader2 className='text-muted-foreground size-4 animate-spin' />
          )}
        </div>

        {data && data.total_participants > 0 && (
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant='secondary' className='gap-1 font-mono text-xs'>
              <Users className='size-3' aria-hidden='true' />
              {t('{{value}} participants', {
                value: formatNumber(data.total_participants, locale),
              })}
            </Badge>
            <Badge variant='secondary' className='gap-1 font-mono text-xs'>
              <Flame className='size-3 text-amber-500' aria-hidden='true' />
              {formatLeaderboardValue(totalValue, metric)}{' '}
              {t(leaderboardValueUnitKey(metric))}
            </Badge>
          </div>
        )}
      </div>

      {!supportsPeriod && (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Referral income ranking is lifetime and cannot be filtered by period.'
          )}
        </p>
      )}

      {renderBody()}
    </div>
  )
}
