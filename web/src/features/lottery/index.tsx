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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Gift } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { getSelf } from '@/lib/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { formatDateTimeObject } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  drawLottery,
  getLotteries,
  getLotteryDraws,
  setLotteryEnabled,
  type Lottery,
  type LotteryDraw,
} from './api'
import { LotteryCreateDialog } from './components/create-dialog'
import { LotteryUserRulesDialog } from './components/user-rules-dialog'

function formatUsageWindow(
  seconds: number,
  t: (key: string, options?: Record<string, unknown>) => string
) {
  if (seconds % 86400 === 0) {
    const days = seconds / 86400
    return days === 1 ? t('1 day') : t('{{value}} days', { value: days })
  }
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600
    return hours === 1 ? t('1 hour') : t('{{value}} hours', { value: hours })
  }
  if (seconds % 60 === 0) {
    const minutes = seconds / 60
    return minutes === 1
      ? t('1 minute')
      : t('{{value}} minutes', { value: minutes })
  }
  return t('{{value}} seconds', { value: seconds })
}

function LotteryActivity(props: {
  activity: Lottery
  onBalanceChange?: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const [now, setNow] = useState(() => Date.now())
  const [resultOpen, setResultOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [result, setResult] = useState<LotteryDraw | undefined>(
    props.activity.result
  )
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const timer = setInterval(refresh, 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const draw = useMutation({
    mutationFn: () => drawLottery(props.activity.id),
    onSuccess: async (value) => {
      setConfirmOpen(false)
      setResult(value)
      setResultOpen(true)
      await client.invalidateQueries({ queryKey: ['lotteries'] })
      if (props.onBalanceChange) {
        await props.onBalanceChange()
      } else {
        await getSelf()
      }
    },
    onError: async (error) => {
      setConfirmOpen(false)
      handleServerError(error)
      await client.invalidateQueries({ queryKey: ['lotteries'] })
    },
  })
  const recordedResult = result ?? props.activity.result
  const started = now >= props.activity.starts_at * 1000
  const ended = now >= props.activity.ends_at * 1000
  const remainingWeight = props.activity.prizes.reduce(
    (sum, prize) => sum + (prize.remaining > 0 ? prize.probability : 0),
    0
  )
  const soldOut =
    props.activity.draw_available === false ||
    (props.activity.guaranteed_win && remainingWeight === 0)
  const ticketQuota = props.activity.ticket_quota ?? 0
  const minUsedQuota = props.activity.min_used_quota ?? 0
  const usedQuotaWindowSeconds = props.activity.used_quota_window_seconds ?? 0
  const userUsedQuota = props.activity.user_used_quota
  const minRecentUsedQuota = props.activity.min_recent_used_quota ?? 0
  const recentUsedQuotaWindowSeconds =
    props.activity.recent_used_quota_window_seconds ?? 0
  const userRecentUsedQuota = props.activity.user_recent_used_quota
  const usageBypassed = props.activity.usage_bypassed === true
  const totalUsageUnmet =
    minUsedQuota > 0 &&
    userUsedQuota !== undefined &&
    userUsedQuota <= minUsedQuota
  const recentUsageUnmet =
    minRecentUsedQuota > 0 &&
    userRecentUsedQuota !== undefined &&
    userRecentUsedQuota < minRecentUsedQuota
  const usageUnmet = !usageBypassed && (totalUsageUnmet || recentUsageUnmet)
  const eligible =
    props.activity.enabled &&
    started &&
    !ended &&
    !recordedResult &&
    !soldOut &&
    !usageUnmet
  let status = t('Available')
  if (!props.activity.enabled) status = t('Disabled')
  else if (ended) status = t('Lottery ended')
  else if (!started) status = t('Lottery starts soon')
  else if (recordedResult) status = t('Already drawn')
  else if (soldOut) status = t('All lottery prizes have been claimed')
  else if (usageUnmet) status = t('Usage requirement not met')
  return (
    <article className='bg-card flex min-w-0 flex-col gap-4 rounded-xl border p-4 sm:p-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-base font-semibold break-words'>
          {props.activity.name}
        </h3>
        <Badge variant={eligible ? 'default' : 'secondary'}>{status}</Badge>
      </div>
      {props.activity.description && (
        <p className='text-muted-foreground text-sm break-words whitespace-pre-wrap'>
          {props.activity.description}
        </p>
      )}
      {props.activity.guaranteed_win && (
        <p className='text-sm font-medium'>{t('100% winning')}</p>
      )}
      <dl className='grid gap-2 text-xs sm:grid-cols-2'>
        <div>
          <dt className='text-muted-foreground'>{t('Lottery start time')}</dt>
          <dd className='mt-1'>
            {formatDateTimeObject(new Date(props.activity.starts_at * 1000))}
          </dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>{t('Lottery end time')}</dt>
          <dd className='mt-1'>
            {formatDateTimeObject(new Date(props.activity.ends_at * 1000))}
          </dd>
        </div>
      </dl>
      {(minUsedQuota > 0 || minRecentUsedQuota > 0) && (
        <div className='text-muted-foreground space-y-1 text-xs'>
          {minUsedQuota > 0 && (
            <p>
              {usedQuotaWindowSeconds > 0
                ? t(
                    'Minimum usage requirement: usage in the last {{window}} must exceed {{quota}}',
                    {
                      window: formatUsageWindow(usedQuotaWindowSeconds, t),
                      quota: formatQuotaWithCurrency(minUsedQuota),
                    }
                  )
                : t(
                    'Minimum usage requirement: total usage must exceed {{quota}}',
                    {
                      quota: formatQuotaWithCurrency(minUsedQuota),
                    }
                  )}
              {userUsedQuota !== undefined &&
                ` · ${t('Your current usage: {{quota}}', {
                  quota: formatQuotaWithCurrency(userUsedQuota),
                })}`}
            </p>
          )}
          {minRecentUsedQuota > 0 && recentUsedQuotaWindowSeconds > 0 && (
            <p>
              {t(
                'Minimum recent usage requirement: usage in the last {{window}} must reach {{quota}}',
                {
                  window: formatUsageWindow(recentUsedQuotaWindowSeconds, t),
                  quota: formatQuotaWithCurrency(minRecentUsedQuota),
                }
              )}
              {userRecentUsedQuota !== undefined &&
                ` · ${t('Your current usage: {{quota}}', {
                  quota: formatQuotaWithCurrency(userRecentUsedQuota),
                })}`}
              {props.activity.bypass_usage_for_new_users &&
                ` · ${t(
                  usageBypassed
                    ? 'Exempted for newly registered account'
                    : 'Accounts registered within this duration are exempted'
                )}`}
            </p>
          )}
        </div>
      )}
      <ul className='divide-y rounded-lg border px-3'>
        {props.activity.prizes.map((prize) => (
          <li
            key={prize.id}
            className='flex flex-wrap items-center justify-between gap-2 py-3'
          >
            <div>
              <span className='text-sm'>{prize.name}</span>
              <p className='text-muted-foreground mt-1 text-xs'>
                {t('Winning probability')}:{' '}
                {formatNumber(
                  props.activity.guaranteed_win
                    ? ((prize.remaining > 0 ? prize.probability : 0) /
                        (remainingWeight || 1)) *
                        100
                    : prize.probability / 100,
                  locale
                )}
                % · {t('Remaining prizes')}:{' '}
                {formatNumber(prize.remaining, locale)}
              </p>
            </div>
            <span className='font-mono text-lg font-semibold tabular-nums'>
              {formatQuotaWithCurrency(prize.quota)}
            </span>
          </li>
        ))}
      </ul>
      <div className='mt-auto flex flex-wrap items-center justify-between gap-3'>
        <p className='text-muted-foreground text-xs'>
          {ticketQuota > 0
            ? t(
                'Ticket price: {{quota}}. Balance is charged for every draw, including no-win results.',
                { quota: formatQuotaWithCurrency(ticketQuota) }
              )
            : t('One free draw per account')}
        </p>
        {recordedResult ? (
          <Button
            variant='outline'
            onClick={() => {
              setResult(recordedResult)
              setResultOpen(true)
            }}
          >
            {t('View draw result')}
          </Button>
        ) : (
          <Button
            disabled={!eligible || draw.isPending}
            onClick={() => {
              if (ticketQuota > 0) {
                setConfirmOpen(true)
              } else {
                draw.mutate()
              }
            }}
          >
            <Gift className='size-4' />
            {t(draw.isPending ? 'Drawing...' : 'Draw now')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!draw.isPending) setConfirmOpen(open)
        }}
        title={t('Confirm draw')}
        desc={t(
          'This draw charges {{quota}} from your balance, even if you win no prize.',
          {
            quota: formatQuotaWithCurrency(ticketQuota),
          }
        )}
        confirmText={t('Draw now')}
        isLoading={draw.isPending}
        handleConfirm={() => draw.mutate()}
      />
      <Dialog
        open={resultOpen}
        onOpenChange={setResultOpen}
        title={t(
          result?.quota_awarded ? 'You won balance!' : 'No prize this time'
        )}
        description={t(
          'The draw result is saved. Refreshing will not draw again.'
        )}
        contentClassName='sm:max-w-md'
        footer={
          <Button onClick={() => setResultOpen(false)}>{t('Close')}</Button>
        }
      >
        {result && result.quota_awarded > 0 ? (
          <div className='space-y-2 py-4 text-center'>
            <p>{result.prize_name}</p>
            <p className='font-mono text-3xl font-semibold tabular-nums'>
              {formatQuotaWithCurrency(result.quota_awarded)}
            </p>
            <p className='text-muted-foreground text-sm'>
              {t('Prize balance has been added to your wallet')}
            </p>
            {result.quota_charged > 0 && (
              <p className='text-muted-foreground text-sm'>
                {t('Ticket charged: {{quota}}', {
                  quota: formatQuotaWithCurrency(result.quota_charged),
                })}
              </p>
            )}
          </div>
        ) : (
          <div className='space-y-2 py-4 text-center'>
            <p>{t('You have used your draw for this activity.')}</p>
            {result && result.quota_charged > 0 && (
              <p className='text-muted-foreground text-sm'>
                {t('Ticket charged: {{quota}}', {
                  quota: formatQuotaWithCurrency(result.quota_charged),
                })}
              </p>
            )}
          </div>
        )}
      </Dialog>
    </article>
  )
}

function LotteryPagination(props: {
  page: number
  total: number
  onChange: (page: number) => void
}) {
  const { t } = useTranslation()
  if (props.total <= 20) return null
  return (
    <div className='flex items-center justify-end gap-2'>
      <Button
        variant='outline'
        size='sm'
        disabled={props.page <= 1}
        onClick={() => props.onChange(props.page - 1)}
      >
        {t('Previous')}
      </Button>
      <span className='text-muted-foreground text-sm'>
        {props.page} / {Math.ceil(props.total / 20)}
      </span>
      <Button
        variant='outline'
        size='sm'
        disabled={props.page * 20 >= props.total}
        onClick={() => props.onChange(props.page + 1)}
      >
        {t('Next')}
      </Button>
    </div>
  )
}

function LotteryAdmin() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const [createOpen, setCreateOpen] = useState(false)
  const [selected, setSelected] = useState<Lottery | null>(null)
  const [rulesActivity, setRulesActivity] = useState<Lottery | null>(null)
  const [page, setPage] = useState(1)
  const [drawPage, setDrawPage] = useState(1)
  const activities = useQuery({
    queryKey: ['lotteries', 'admin', page],
    queryFn: () => getLotteries(true, page),
  })
  const draws = useQuery({
    queryKey: ['lottery-draws', selected?.id, drawPage],
    queryFn: () => getLotteryDraws(selected?.id ?? 0, drawPage),
    enabled: selected !== null,
  })
  const toggle = useMutation({
    mutationFn: (activity: Lottery) =>
      setLotteryEnabled(activity.id, !activity.enabled),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['lotteries'] })
    },
  })
  return (
    <section className='space-y-3 border-t pt-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-sm font-semibold'>{t('Manage lotteries')}</h3>
        <Button size='sm' variant='outline' onClick={() => setCreateOpen(true)}>
          {t('Create lottery')}
        </Button>
      </div>
      {activities.isLoading && (
        <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
      )}
      {activities.isError && (
        <Button variant='outline' onClick={() => activities.refetch()}>
          {t('Retry')}
        </Button>
      )}
      <div className='space-y-2'>
        {activities.data?.items.map((activity) => (
          <div
            key={activity.id}
            className='flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3'
          >
            <div>
              <p className='text-sm font-medium'>{activity.name}</p>
              <p className='text-muted-foreground mt-1 text-xs'>
                {t(activity.enabled ? 'Enabled' : 'Disabled')} ·{' '}
                {t('Draw count')}: {formatNumber(activity.draw_count, locale)}
                {(activity.min_used_quota ?? 0) > 0 &&
                  ` · ${
                    (activity.used_quota_window_seconds ?? 0) > 0
                      ? t(
                          'Minimum usage requirement: usage in the last {{window}} must exceed {{quota}}',
                          {
                            window: formatUsageWindow(
                              activity.used_quota_window_seconds ?? 0,
                              t
                            ),
                            quota: formatQuotaWithCurrency(
                              activity.min_used_quota ?? 0
                            ),
                          }
                        )
                      : t(
                          'Minimum usage requirement: total usage must exceed {{quota}}',
                          {
                            quota: formatQuotaWithCurrency(
                              activity.min_used_quota ?? 0
                            ),
                          }
                        )
                  }`}
                {(activity.min_recent_used_quota ?? 0) > 0 &&
                  (activity.recent_used_quota_window_seconds ?? 0) > 0 &&
                  ` · ${t(
                    'Minimum recent usage requirement: usage in the last {{window}} must reach {{quota}}',
                    {
                      window: formatUsageWindow(
                        activity.recent_used_quota_window_seconds ?? 0,
                        t
                      ),
                      quota: formatQuotaWithCurrency(
                        activity.min_recent_used_quota ?? 0
                      ),
                    }
                  )}${
                    activity.bypass_usage_for_new_users
                      ? ` (${t('New accounts exempted')})`
                      : ''
                  }`}
              </p>
            </div>
            <div className='flex flex-wrap gap-2'>
              <Button
                size='sm'
                variant='outline'
                onClick={() => setRulesActivity(activity)}
              >
                {t('User prize rules')}
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(activity)}
              >
                {t(activity.enabled ? 'Disable' : 'Enable')}
              </Button>
              <Button
                size='sm'
                variant='ghost'
                onClick={() => {
                  setDrawPage(1)
                  setSelected(activity)
                }}
              >
                {t('Draw records')}
              </Button>
            </div>
          </div>
        ))}
      </div>
      <LotteryPagination
        page={page}
        total={activities.data?.total ?? 0}
        onChange={setPage}
      />
      {rulesActivity && (
        <LotteryUserRulesDialog
          activity={rulesActivity}
          onClose={() => setRulesActivity(null)}
        />
      )}
      {createOpen && <LotteryCreateDialog open onOpenChange={setCreateOpen} />}
      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        title={t('Draw records')}
        description={selected?.name}
      >
        {draws.isLoading ? (
          <p>{t('Loading...')}</p>
        ) : (
          <StaticDataTable
            data={draws.data?.items ?? []}
            getRowKey={(record) => record.id}
            columns={[
              {
                id: 'user',
                header: t('User ID'),
                cell: (record) => record.user_id,
              },
              {
                id: 'prize',
                header: t('Prize'),
                cell: (record) => record.prize_name || t('No prize this time'),
              },
              {
                id: 'balance',
                header: t('Prize balance'),
                cell: (record) => formatQuotaWithCurrency(record.quota_awarded),
              },
              {
                id: 'charged',
                header: t('Ticket charged'),
                cell: (record) => formatQuotaWithCurrency(record.quota_charged),
              },
              {
                id: 'date',
                header: t('Time'),
                cell: (record) =>
                  formatDateTimeObject(new Date(record.created_at * 1000)),
              },
            ]}
            emptyContent={t('No draw records yet')}
          />
        )}
        {draws.isError && (
          <ErrorState
            title={t('Failed to load')}
            onRetry={() => {
              void draws.refetch()
            }}
          />
        )}
        <LotteryPagination
          page={drawPage}
          total={draws.data?.total ?? 0}
          onChange={setDrawPage}
        />
      </Dialog>
    </section>
  )
}

export function LotteryPanel(props: { onBalanceChange?: () => Promise<void> }) {
  const { t } = useTranslation()
  const isAdmin = useAuthStore(
    (state) => (state.auth.user?.role ?? 0) >= ROLE.ADMIN
  )
  useSystemConfigStore((state) => state.config.currency)
  const [page, setPage] = useState(1)
  const [showMore, setShowMore] = useState(false)
  const userId = useAuthStore((state) => state.auth.user?.id)
  const activities = useQuery({
    queryKey: ['lotteries', 'user', userId, page],
    queryFn: () => getLotteries(false, page),
    refetchOnWindowFocus: true,
  })
  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2'>
          <Gift className='size-5' />
          {t('Balance lottery')}
        </CardTitle>
        <CardDescription>
          {t('Each account can draw once per activity.')}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {activities.isLoading && (
          <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
        )}
        {activities.isError && (
          <ErrorState
            title={t('Failed to load lotteries')}
            className='min-h-24'
            onRetry={() => {
              void activities.refetch()
            }}
          />
        )}
        {activities.data?.items.length === 0 && (
          <EmptyState
            icon={Gift}
            title={t('No lottery activities yet')}
            className='min-h-24'
          />
        )}
        <div className='grid gap-4 lg:grid-cols-2'>
          {activities.data?.items.slice(0, 2).map((activity) => (
            <LotteryActivity
              key={`${userId}:${activity.id}`}
              activity={activity}
              onBalanceChange={props.onBalanceChange}
            />
          ))}
        </div>
        {(activities.data?.items.length ?? 0) > 2 && (
          <Collapsible
            open={showMore}
            onOpenChange={setShowMore}
            className='space-y-4'
          >
            <CollapsibleContent className='grid gap-4 lg:grid-cols-2'>
              {activities.data?.items.slice(2).map((activity) => (
                <LotteryActivity
                  key={`${userId}:${activity.id}`}
                  activity={activity}
                  onBalanceChange={props.onBalanceChange}
                />
              ))}
            </CollapsibleContent>
            <CollapsibleTrigger
              render={<Button variant='outline' className='w-full' />}
            >
              {showMore ? t('Collapse') : t('Show more')}
            </CollapsibleTrigger>
          </Collapsible>
        )}
        <LotteryPagination
          page={page}
          total={activities.data?.total ?? 0}
          onChange={(nextPage) => {
            setPage(nextPage)
            setShowMore(false)
          }}
        />
        {isAdmin && <LotteryAdmin />}
      </CardContent>
    </Card>
  )
}
