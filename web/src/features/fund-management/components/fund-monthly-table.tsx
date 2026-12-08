import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import i18n from '@/i18n/config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { formatCNY } from '../lib/format'
import type { FundMonthlyRow } from '../types'
import { FUND_POSITION_QUERY_KEY } from './fund-summary-query'

export function FundMonthlyTable() {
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
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const monthly: FundMonthlyRow[] = data?.monthly ?? []
  const columns: StaticDataTableColumn<FundMonthlyRow>[] = [
    { id: 'month', header: t('Month'), cell: (row) => row.month },
    { id: 'income', header: t('Income'), cell: (row) => formatCNY(row.income) },
    {
      id: 'consumed_usd',
      header: t('Net consumed (USD)'),
      cell: (row) => `$${formatNumber(row.consumed_usd, locale)}`,
    },
    {
      id: 'cost',
      header: t('Consumption cost'),
      cell: (row) => formatCNY(row.cost),
    },
    {
      id: 'profit',
      header: t('Monthly profit'),
      cell: (row) => formatCNY(row.profit),
    },
  ]
  return (
    <div className='flex flex-col gap-3'>
      {isLoading ? (
        <LoadingState message={t('Loading fund summary...')} />
      ) : (
        <StaticDataTable
          columns={columns}
          data={monthly}
          getRowKey={(row) => row.month}
          empty={!isError && monthly.length === 0}
          emptyContent={
            <EmptyState
              title={t('No monthly data')}
              description={t(
                'Monthly income, consumption and profit will appear here.'
              )}
            />
          }
        />
      )}
    </div>
  )
}
