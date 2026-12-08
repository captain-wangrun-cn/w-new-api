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
import { formatTimestampToDate } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'

import { getFundEntries } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { formatCNY } from '../lib/format'
import { getFundEntryTypeLabelKey } from '../lib/fund-form'
import { summarizeFundOverview } from '../lib/fund-overview'
import { FundMonthlyChart } from './fund-monthly-chart'
import { FundProfitRangeCard } from './fund-profit-range-card'
import { FundSummaryCards } from './fund-summary-cards'
import { useFundSummary } from './use-fund-summary'

export function FundOverviewWorkspace() {
  const { t } = useTranslation()
  const summaryQuery = useFundSummary()
  const entriesQuery = useQuery({
    queryKey: ['fund-entries', 'overview-recent'],
    queryFn: async () => {
      const result = await getFundEntries({ p: 1, page_size: 5 })
      if (!result.success) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_ENTRIES_FAILED))
      }
      return result.data?.items ?? []
    },
  })
  const summary = summaryQuery.data
  const overview = summary ? summarizeFundOverview(summary) : undefined
  const entries = entriesQuery.data ?? []
  const recentMonths = overview?.recentMonths ?? []

  let entriesContent
  if (entriesQuery.isLoading) {
    entriesContent = (
      <div
        className='flex flex-col gap-2'
        aria-label={t('Loading fund entries')}
      >
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className='bg-muted h-12 animate-pulse rounded-lg' />
        ))}
      </div>
    )
  } else if (entriesQuery.isError) {
    entriesContent = (
      <EmptyState
        title={t('Failed to load')}
        description={t('Please try again later.')}
      />
    )
  } else if (entries.length === 0) {
    entriesContent = (
      <EmptyState
        title={t('No Fund Entries Found')}
        description={t(
          'No fund entries recorded yet. Add profit withdrawals and upstream recharges to track your balance.'
        )}
      />
    )
  } else {
    entriesContent = (
      <ul className='divide-y'>
        {entries.map((entry) => (
          <li
            key={entry.id}
            className='flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0'
          >
            <div className='min-w-0'>
              <p className='truncate text-sm font-medium'>
                {t(getFundEntryTypeLabelKey(entry.entry_type))}
              </p>
              <p className='text-muted-foreground truncate text-xs'>
                {entry.note || formatTimestampToDate(entry.create_time)}
              </p>
            </div>
            <p className='shrink-0 font-mono text-sm font-semibold tabular-nums'>
              {formatCNY(entry.amount)}
            </p>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className='flex flex-col gap-5'>
      <FundSummaryCards />
      <FundProfitRangeCard />
      <div className='grid items-start gap-5 2xl:grid-cols-[minmax(0,1.4fr)_minmax(21rem,0.8fr)]'>
        <div className='flex min-w-0 flex-col gap-5'>
          <FundMonthlyChart
            rows={recentMonths}
            loading={summaryQuery.isLoading}
            error={summaryQuery.isError}
            showHeader
            showTable={false}
            title={t('Six-month movement')}
          />
          {summary && (
            <Card className='rounded-2xl'>
              <CardHeader>
                <CardTitle>{t('Working capital composition')}</CardTitle>
                <CardDescription>
                  {t(
                    'How book balance reconciles against withdrawals, upstream recharges, and adjustments.'
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className='grid gap-2 sm:grid-cols-3'>
                {overview?.workingCapital.map((entry) => (
                  <div
                    key={entry.kind}
                    className='bg-muted/20 rounded-xl border p-3'
                  >
                    <p className='text-muted-foreground text-xs'>
                      {t(getFundEntryTypeLabelKey(entry.kind))}
                    </p>
                    <p className='mt-1 truncate font-mono text-sm font-semibold tabular-nums'>
                      {entry.amount}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
        <Card className='rounded-2xl'>
          <CardHeader>
            <CardTitle>{t('Recent Fund Entries')}</CardTitle>
            <CardDescription>
              {t('Latest additions to the operating ledger.')}
            </CardDescription>
          </CardHeader>
          <CardContent>{entriesContent}</CardContent>
        </Card>
      </div>
    </div>
  )
}
