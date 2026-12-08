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
  ArrowDownToLine,
  Banknote,
  Landmark,
  PiggyBank,
  TrendingUp,
  Wallet,
  WalletMinimal,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent } from '@/components/ui/card'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import i18n from '@/i18n/config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES, FUND_COST_MODE } from '../constants'
import { formatCNY } from '../lib/format'

export function FundSummaryCards() {
  const { t } = useTranslation()
  const { data, isLoading, isError } = useQuery({
    queryKey: ['fund-summary'],
    queryFn: async () => {
      const result = await getFundSummary()
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })

  const summary = data
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const providerLabels = new Map<string, string>([
    ['epay', t('Epay')],
    ['', t('Legacy orders')],
  ])
  const costUnitLabel =
    summary?.cost_mode === FUND_COST_MODE.RATIO
      ? t('Sale price × {{percent}}%', { percent: summary.cost_ratio })
      : formatCNY(summary?.cost_unit_price ?? 0)
  const costUnset =
    !!summary && summary.cost_unit_price <= 0 && summary.net_consumed_usd > 0

  return (
    <div className='flex flex-col gap-4'>
      {costUnset && (
        <Alert className='border-rose-700/20 bg-rose-50/70 dark:bg-rose-950/20'>
          <Banknote className='size-4' />
          <AlertTitle>{t('Cost price not configured')}</AlertTitle>
          <AlertDescription>
            {t(
              'The upstream cost price is not set yet, so consumption cost is counted as ¥0 and profit is overestimated. Set the cost mode and price below.'
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card className='overflow-hidden rounded-2xl'>
        <div className='grid sm:grid-cols-2 xl:grid-cols-4'>
          <div className='p-4 sm:p-5'>
            <StatCard
              title={t('Total Income')}
              value={summary ? formatCNY(summary.income.total) : '-'}
              description={t(
                'Actual CNY received from epay and legacy recharges'
              )}
              icon={Wallet}
              tone='accent-1'
              loading={isLoading}
              error={isError}
              details={summary?.income.by_provider.map((row) => ({
                label: providerLabels.get(row.provider) ?? row.provider,
                value: formatCNY(row.money),
              }))}
            />
          </div>
          <div className='border-t p-4 sm:border-l sm:p-5 xl:border-t-0'>
            <StatCard
              title={t('Consumption Cost')}
              value={summary ? formatCNY(summary.cost_total) : '-'}
              description={t('Net consumed quota priced at the upstream cost')}
              icon={Banknote}
              loading={isLoading}
              error={isError}
              details={
                summary && [
                  {
                    label: t('Net consumed'),
                    value: `$${formatNumber(summary.net_consumed_usd, locale)}`,
                  },
                  { label: t('Unit cost'), value: costUnitLabel },
                ]
              }
            />
          </div>
          <div className='border-t p-4 sm:border-l sm:p-5 xl:border-t-0'>
            <StatCard
              title={t('Realized Profit')}
              value={summary ? formatCNY(summary.realized_profit) : '-'}
              description={t(
                'Total income (including extra income) minus cost'
              )}
              icon={TrendingUp}
              tone='accent-1'
              loading={isLoading}
              error={isError}
              details={
                summary && [
                  {
                    label: t('Extra income'),
                    value: formatCNY(summary.extra_income),
                  },
                ]
              }
            />
          </div>
          <div className='border-t p-4 sm:border-l sm:p-5 xl:border-t-0'>
            <StatCard
              title={t('Withdrawn Profit')}
              value={summary ? formatCNY(summary.withdrawn) : '-'}
              description={t('Profit taken out of the alt account so far')}
              icon={ArrowDownToLine}
              loading={isLoading}
              error={isError}
            />
          </div>
        </div>
      </Card>

      <Card className='overflow-hidden rounded-2xl'>
        <CardContent className='grid grid-cols-1 gap-0 p-0 sm:grid-cols-3'>
          <div className='p-4 sm:p-5'>
            <StatCard
              title={t('Available Profit')}
              value={summary ? formatCNY(summary.available_profit) : '-'}
              description={t(
                'Realized profit minus withdrawn profit and reserved future cost'
              )}
              icon={PiggyBank}
              tone='accent-2'
              loading={isLoading}
              error={isError}
              details={
                summary && [
                  {
                    label: t('Reserved future cost'),
                    value: formatCNY(summary.future_cost),
                    tone: 'muted',
                  },
                ]
              }
            />
          </div>
          <div className='border-t p-4 sm:border-t-0 sm:border-l sm:p-5'>
            <StatCard
              title={t('Upstream Recharge Spent')}
              value={summary ? formatCNY(summary.upstream_spent) : '-'}
              description={t('Money spent recharging upstream providers')}
              icon={Landmark}
              loading={isLoading}
              error={isError}
            />
          </div>
          <div className='border-t p-4 sm:border-t-0 sm:border-l sm:p-5'>
            <StatCard
              title={t('Book Balance')}
              value={summary ? formatCNY(summary.book_balance) : '-'}
              description={t(
                'Income minus withdrawals and upstream spending plus adjustments'
              )}
              icon={WalletMinimal}
              tone='accent-3'
              loading={isLoading}
              error={isError}
              details={
                summary && [
                  {
                    label: t('Adjustments'),
                    value: formatCNY(summary.adjustment),
                  },
                ]
              }
            />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
