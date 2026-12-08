import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { formatCNY } from '../lib/format'
import { FundMonthlyChart } from './fund-monthly-chart'

export function FundMonthlyWorkspace() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['fund-summary'],
    queryFn: async () => {
      const result = await getFundSummary()
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })
  const rows = query.data?.monthly ?? []
  const latest = rows.slice(-3).reverse()
  let recentContent
  if (query.isLoading) {
    recentContent = (
      <div
        className='grid gap-3 sm:grid-cols-3'
        aria-label={t('Loading monthly data')}
      >
        {[0, 1, 2].map((item) => (
          <div key={item} className='bg-muted h-24 animate-pulse rounded-xl' />
        ))}
      </div>
    )
  } else if (query.isError) {
    recentContent = (
      <EmptyState
        title={t('Failed to load')}
        description={t('Please try again later.')}
      />
    )
  } else if (latest.length === 0) {
    recentContent = (
      <EmptyState
        title={t('No monthly data')}
        description={t(
          'Monthly income, consumption and profit will appear here.'
        )}
      />
    )
  } else {
    recentContent = (
      <div className='grid gap-3 sm:grid-cols-3'>
        {latest.map((row) => (
          <article key={row.month} className='bg-card/70 rounded-xl border p-4'>
            <h3 className='text-muted-foreground text-xs font-semibold tracking-wider uppercase'>
              {row.month}
            </h3>
            <div className='mt-4 grid grid-cols-3 gap-2'>
              <div>
                <p className='text-muted-foreground text-[10px]'>
                  {t('Income')}
                </p>
                <p className='mt-1 truncate font-mono text-sm font-semibold tabular-nums'>
                  {formatCNY(row.income)}
                </p>
              </div>
              <div>
                <p className='text-muted-foreground text-[10px]'>
                  {t('Consumption cost')}
                </p>
                <p className='mt-1 truncate font-mono text-sm font-semibold text-rose-700 tabular-nums dark:text-rose-300'>
                  {formatCNY(row.cost)}
                </p>
              </div>
              <div>
                <p className='text-muted-foreground text-[10px]'>
                  {t('Monthly profit')}
                </p>
                <p className='mt-1 truncate font-mono text-sm font-semibold text-emerald-700 tabular-nums dark:text-emerald-300'>
                  {formatCNY(row.profit)}
                </p>
              </div>
            </div>
          </article>
        ))}
      </div>
    )
  }
  return (
    <div className='flex flex-col gap-5'>
      <Card className='overflow-hidden rounded-2xl'>
        <CardHeader>
          <CardTitle>{t('Latest monthly close')}</CardTitle>
          <CardDescription>
            {t('A recent view of recharge income less model consumption cost.')}
          </CardDescription>
        </CardHeader>
        <CardContent>{recentContent}</CardContent>
      </Card>
      <FundMonthlyChart
        rows={rows}
        loading={query.isLoading}
        error={query.isError}
        showTable
      />
    </div>
  )
}
