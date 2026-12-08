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
import { AlertTriangle, Layers, RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { getUpstreamQuota } from '@/features/dashboard/api'
import {
  getUpstreamQuotaDisplayGroups,
  UPSTREAM_QUOTA_MODEL_NAMES,
} from '@/features/dashboard/lib/upstream-quota-display'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { PanelWrapper } from '../ui/panel-wrapper'

export function UpstreamQuotaPanel() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const query = useQuery({
    queryKey: ['dashboard', 'upstream-quota'],
    queryFn: async ({ signal }) => {
      const response = requireServerSuccess(await getUpstreamQuota(signal))
      return response.data
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
    meta: { errorToast: false },
  })
  const snapshot = query.data
  const providers = getUpstreamQuotaDisplayGroups(snapshot?.providers ?? [])
  const stale = Boolean(query.isError || snapshot?.stale)
  const failed = query.isError || Boolean(snapshot?.error)
  const hasValues = providers.some((provider) => provider.windows.length > 0)
  const filteredEmpty = snapshot?.filtered && !query.isError
  const formatTime = (timestamp: number) =>
    new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(timestamp * 1000))

  return (
    <PanelWrapper
      title={
        <span className='flex items-center gap-2'>
          <IconBadge tone='info' size='sm'>
            <Layers aria-hidden='true' />
          </IconBadge>
          {t('Upstream quota')}
        </span>
      }
      description={t('Remaining limits across upstream accounts')}
      loading={query.isPending}
      height='h-80'
      contentClassName='p-0'
      headerActions={
        <Button
          variant='ghost'
          size='sm'
          className='size-7 p-0'
          disabled={query.isFetching}
          aria-label={t('Refresh upstream quota')}
          onClick={() => void query.refetch()}
        >
          <RotateCw
            className={cn(
              'size-3.5',
              query.isFetching && 'animate-spin motion-reduce:animate-none'
            )}
            aria-hidden='true'
          />
        </Button>
      }
    >
      {failed && !filteredEmpty && !hasValues && providers.length === 0 && (
        <ErrorState
          title={t('Upstream quota is temporarily unavailable')}
          description={t('Try again later or contact the administrator')}
          onRetry={() => void query.refetch()}
          className='min-h-80'
        />
      )}
      {(!failed || filteredEmpty) && providers.length === 0 && (
        <EmptyState
          title={
            snapshot?.filtered
              ? t('No upstream quota selected')
              : t('No active upstream accounts')
          }
          description={
            snapshot?.filtered
              ? t('Select providers and model types in content settings')
              : t('Upstream quota will appear after accounts are connected')
          }
          className='min-h-80'
        />
      )}
      {providers.length > 0 && (
        <ScrollArea className='h-80'>
          {stale && (
            <div
              role='status'
              className='bg-muted/40 flex items-start gap-2 border-b px-4 py-2 text-xs sm:px-5'
            >
              <AlertTriangle
                className='mt-0.5 size-3.5 shrink-0'
                aria-hidden='true'
              />
              <span>
                {t(
                  'Quota refresh failed. Previous results may be out of date.'
                )}
              </span>
            </div>
          )}
          {providers.map((provider) => {
            const customName = snapshot?.display_names?.[provider.modelType]
            const displayName =
              customName || t(UPSTREAM_QUOTA_MODEL_NAMES[provider.modelType])
            return (
              <section key={provider.key} aria-label={displayName}>
                <div className='bg-muted/30 border-border/60 flex flex-wrap items-center justify-between gap-1 border-b px-4 py-2 sm:px-5'>
                  <h4 className='min-w-0 text-sm font-semibold break-words'>
                    {displayName}
                  </h4>
                  <span className='text-muted-foreground text-xs'>
                    {t('{{accounts}} accounts · {{samples}} checked', {
                      accounts: formatNumber(provider.account_count, locale),
                      samples: formatNumber(provider.queried_count, locale),
                    })}
                  </span>
                </div>
                {provider.unsupported && (
                  <p className='text-muted-foreground px-4 py-3 text-xs sm:px-5'>
                    {t('Quota query is not supported for this upstream')}
                  </p>
                )}
                {!provider.unsupported && provider.windows.length === 0 && (
                  <p className='text-muted-foreground px-4 py-3 text-xs sm:px-5'>
                    {t('No quota data available')}
                  </p>
                )}
                {!provider.unsupported && provider.windows.length > 0 && (
                  <dl className='divide-border/40 divide-y'>
                    {provider.windows.map((window) => {
                      // Older snapshots can only provide a mean when all values match.
                      let average = window.remaining_average
                      if (
                        average == null &&
                        window.remaining_min === window.remaining_max
                      ) {
                        average = window.remaining_min
                      }
                      const remaining =
                        average == null
                          ? t('No quota data available')
                          : `${formatNumber(average, locale)}%`
                      const label = window.label
                        .split(' · ')
                        .filter(
                          (part) =>
                            part !==
                            UPSTREAM_QUOTA_MODEL_NAMES[provider.modelType]
                        )
                        .map((part) => t(part))
                        .join(' · ')
                      return (
                        <div
                          key={window.key}
                          className='min-w-0 px-4 py-2.5 sm:px-5'
                        >
                          <div className='flex items-start justify-between gap-3'>
                            <dt className='min-w-0 text-xs font-medium break-words'>
                              {label}
                            </dt>
                            <dd className='shrink-0 text-sm font-semibold tabular-nums'>
                              {average == null
                                ? remaining
                                : t('{{percent}} average remaining', {
                                    percent: remaining,
                                  })}
                            </dd>
                          </div>
                          <div className='mt-2'>
                            {average != null && (
                              <Progress
                                value={average}
                                aria-label={`${displayName} · ${label} · ${t('Average remaining quota')}`}
                                aria-valuetext={remaining}
                                className={cn(
                                  '[&_[data-slot=progress-track]]:h-1.5 [&_[data-slot=progress-indicator]]:motion-reduce:transition-none',
                                  average <= 10 &&
                                    '[&_[data-slot=progress-indicator]]:bg-destructive'
                                )}
                              />
                            )}
                          </div>
                          <div className='text-muted-foreground mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs'>
                            <span>
                              {t(
                                '{{available}}/{{samples}} accounts with quota',
                                {
                                  available: formatNumber(
                                    window.available_count,
                                    locale
                                  ),
                                  samples: formatNumber(
                                    window.account_count,
                                    locale
                                  ),
                                }
                              )}
                            </span>
                            <span>
                              {window.reset_at
                                ? t('Resets {{time}}', {
                                    time: formatTime(window.reset_at),
                                  })
                                : t('Reset time unavailable')}
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </dl>
                )}
                {provider.failed_count > 0 && (
                  <p className='text-muted-foreground px-4 pb-2 text-xs sm:px-5'>
                    {t('{{accounts}} accounts could not be checked', {
                      accounts: formatNumber(provider.failed_count, locale),
                    })}
                  </p>
                )}
              </section>
            )
          })}
          <div className='text-muted-foreground border-t px-4 py-2 text-xs sm:px-5'>
            {snapshot?.updated_at
              ? t('Updated {{time}}', { time: formatTime(snapshot.updated_at) })
              : t('Not checked yet')}
            <p className='mt-1'>
              {t(
                'Average remaining percentages use account samples with quota data, not a combined balance'
              )}
            </p>
          </div>
        </ScrollArea>
      )}
    </PanelWrapper>
  )
}
