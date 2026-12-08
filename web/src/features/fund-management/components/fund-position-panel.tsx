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
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  ShieldCheck,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES, FUND_COST_MODE } from '../constants'
import { formatCNY } from '../lib/format'
import {
  selectFundPositionSummary,
  FUND_POSITION_QUERY_KEY,
} from '../lib/fund-position'

export function FundPositionPanel() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useQuery({
    queryKey: FUND_POSITION_QUERY_KEY,
    queryFn: async () => {
      const result = await getFundSummary()
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })

  if (isLoading) {
    return <Skeleton className='h-56 w-full rounded-2xl sm:h-64' />
  }
  if (isError || !data) {
    return (
      <Alert variant='destructive'>
        <Banknote className='size-4' />
        <AlertTitle>{t('Failed to load')}</AlertTitle>
        <AlertDescription>
          {t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED)}
        </AlertDescription>
      </Alert>
    )
  }

  const position = selectFundPositionSummary(data)
  const costLabel =
    data.cost_mode === FUND_COST_MODE.RATIO
      ? t('Sale price × {{percent}}%', { percent: data.cost_ratio })
      : formatCNY(data.cost_unit_price)
  const stats = [
    {
      label: t('Realized profit'),
      value: formatCNY(data.realized_profit),
      icon: ArrowUpRight,
      tone: 'text-emerald-700 dark:text-emerald-300',
    },
    {
      label: t('Reserved principal'),
      value: formatCNY(data.reserved_principal),
      icon: ShieldCheck,
      tone: 'text-slate-700 dark:text-slate-200',
    },
    {
      label: t('Consumption cost'),
      value: formatCNY(data.cost_total),
      icon: ArrowDownLeft,
      tone: 'text-rose-700 dark:text-rose-300',
    },
  ]

  return (
    <section
      aria-labelledby='fund-position-title'
      className='relative isolate overflow-hidden rounded-2xl border border-emerald-950/15 bg-[linear-gradient(118deg,#f5f7f4_0%,#edf4ef_52%,#e6efeb_100%)] shadow-sm dark:border-emerald-100/10 dark:bg-[linear-gradient(118deg,#111c19_0%,#14251f_55%,#18352b_100%)]'
    >
      <div
        aria-hidden='true'
        className='pointer-events-none absolute -top-28 right-[8%] size-72 rounded-full bg-[#2f8f9d]/10 blur-3xl'
      />
      <div className='relative grid gap-0 xl:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)]'>
        <div className='flex min-w-0 flex-col justify-between gap-7 p-5 sm:p-7'>
          <div className='flex flex-col gap-4'>
            <div className='flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-emerald-900/65 uppercase dark:text-emerald-100/60'>
              <span className='size-1.5 rounded-full bg-[#2f765b]' />
              {t('Fund position')}
            </div>
            <div className='flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-5'>
              <div className='min-w-0'>
                <h3
                  id='fund-position-title'
                  className='text-muted-foreground text-sm font-medium'
                >
                  {t('Available Profit')}
                </h3>
                <p className='mt-2 font-mono text-4xl font-semibold tracking-[-0.06em] break-all text-[#14382f] tabular-nums sm:text-5xl dark:text-emerald-50'>
                  {formatCNY(data.available_profit)}
                </p>
              </div>
              <div className='min-w-0 border-t border-emerald-950/10 pt-3 sm:max-w-52 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-5 dark:border-emerald-100/10'>
                <p className='text-muted-foreground text-xs'>
                  {t('Book Balance')}
                </p>
                <p className='mt-1 font-mono text-xl font-semibold tracking-tight break-all text-[#14382f] tabular-nums sm:text-2xl dark:text-emerald-50'>
                  {formatCNY(data.book_balance)}
                </p>
              </div>
            </div>
            <p className='text-muted-foreground max-w-2xl text-xs leading-relaxed sm:text-sm'>
              {t(
                'Available profit is realized profit less withdrawals and estimated future upstream cost.'
              )}
            </p>
          </div>

          <div className='flex flex-col gap-2.5'>
            <div className='flex items-center justify-between gap-3 text-xs'>
              <span className='flex items-center gap-1.5 font-medium text-emerald-950/75 dark:text-emerald-50/80'>
                <ShieldCheck className='size-3.5' aria-hidden='true' />
                {t('Reserved principal')}
              </span>
              <span className='font-mono font-semibold tabular-nums'>
                {formatCNY(data.reserved_principal)}
              </span>
            </div>
            {position.reserveTrackAvailable ? (
              <div
                role='img'
                aria-label={t(
                  'Reserved principal: {{reserved}} of book balance {{balance}}',
                  {
                    reserved: formatCNY(data.reserved_principal),
                    balance: formatCNY(data.book_balance),
                  }
                )}
                className='flex h-3 overflow-hidden rounded-full bg-white/80 ring-1 ring-emerald-950/10 dark:bg-black/20 dark:ring-white/10'
              >
                <span
                  className='h-full bg-[#14382f] transition-[width] duration-500 motion-reduce:transition-none dark:bg-[#2f765b]'
                  style={{ width: `${position.reserveRatio ?? 0}%` }}
                />
                <span className='h-full flex-1 bg-[#2f8f9d]/50 dark:bg-[#5db4b9]/60' />
              </div>
            ) : (
              <div className='text-muted-foreground rounded-lg bg-white/55 px-3 py-2 text-xs dark:bg-black/15'>
                {t(
                  'Reserve comparison is unavailable while book balance or available profit is below zero.'
                )}
              </div>
            )}
            {data.cost_unit_price <= 0 && data.net_consumed_usd > 0 && (
              <Alert className='mt-2 border-rose-700/20 bg-rose-50/80 text-rose-950 dark:bg-rose-950/20 dark:text-rose-100'>
                <Banknote className='size-4' />
                <AlertTitle>{t('Cost price not configured')}</AlertTitle>
                <AlertDescription>
                  {t(
                    'Consumption cost is currently counted as ¥0. Configure the upstream cost basis before relying on profit figures.'
                  )}
                </AlertDescription>
              </Alert>
            )}
          </div>
        </div>

        <div className='grid grid-cols-1 border-t border-emerald-950/10 bg-white/35 sm:grid-cols-3 xl:grid-cols-1 xl:border-t-0 xl:border-l dark:border-emerald-100/10 dark:bg-black/10'>
          {stats.map((item, index) => {
            const Icon = item.icon
            return (
              <div
                key={item.label}
                className={`flex items-center justify-between gap-4 px-5 py-4 sm:px-4 xl:px-6 ${index > 0 ? 'border-t border-emerald-950/10 sm:border-t-0 sm:border-l xl:border-t xl:border-l-0 dark:border-emerald-100/10' : ''}`}
              >
                <div className='flex min-w-0 items-center gap-3'>
                  <span className='flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/70 ring-1 ring-emerald-950/10 dark:bg-white/5 dark:ring-white/10'>
                    <Icon
                      className={`size-4 ${item.tone}`}
                      aria-hidden='true'
                    />
                  </span>
                  <div className='min-w-0'>
                    <p className='text-muted-foreground truncate text-xs'>
                      {item.label}
                    </p>
                    <p
                      className={`mt-1 truncate font-mono text-lg font-semibold tabular-nums ${item.tone}`}
                    >
                      {item.value}
                    </p>
                  </div>
                </div>
              </div>
            )
          })}
          <div className='grid grid-cols-2 border-t border-emerald-950/10 sm:col-span-3 xl:col-span-1 xl:grid-cols-2 dark:border-emerald-100/10'>
            <div className='px-5 py-3 sm:px-4 xl:px-6'>
              <p className='text-muted-foreground text-[11px] tracking-wide uppercase'>
                {t('Current cost basis')}
              </p>
              <p className='mt-1 truncate font-mono text-sm font-semibold tabular-nums'>
                {costLabel}
              </p>
            </div>
            <div className='border-l border-emerald-950/10 px-5 py-3 sm:px-4 xl:px-6 dark:border-emerald-100/10'>
              <p className='text-muted-foreground text-[11px] tracking-wide uppercase'>
                {t('Latest month income')}
              </p>
              <p className='mt-1 truncate font-mono text-sm font-semibold tabular-nums'>
                {position.latestMonth
                  ? formatCNY(position.latestMonth.income)
                  : formatCNY(0)}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
