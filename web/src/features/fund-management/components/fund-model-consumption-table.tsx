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
import type { TFunction } from 'i18next'
import { Coins } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import i18n from '@/i18n/config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { formatCNY } from '../lib/format'
import type { FundModelCostRow } from '../types'
import { FUND_POSITION_QUERY_KEY } from './fund-summary-query'

function formatTokens(value: number, locale: string | undefined): string {
  if (value <= 0) return '-'
  if (value >= 1_000_000) {
    return `${formatNumber(value / 1_000_000, locale)}M`
  }
  if (value >= 1_000) {
    return `${formatNumber(value / 1_000, locale)}K`
  }
  return formatNumber(value, locale)
}

function priceTypeLabel(t: TFunction, priceType: string): string {
  if (priceType === 'ratio') return t('Ratio')
  if (priceType === 'expression') return t('Expression')
  if (priceType === 'call') return t('Per call')
  if (priceType === 'token') return t('Per token')
  return t('Default')
}

export function FundModelConsumptionTable() {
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
  const rows: FundModelCostRow[] = data?.cost_by_model ?? []

  const columns: StaticDataTableColumn<FundModelCostRow>[] = [
    {
      id: 'model_name',
      header: t('Model'),
      cell: (row) => (
        <div className='flex items-center gap-2'>
          <span className='font-medium'>
            {row.model_name === '' ? t('Unrecorded model') : row.model_name}
          </span>
          {(row.unpriced_calls ?? 0) > 0 && (
            <span className='text-destructive text-xs'>
              {t('Missing cost snapshots: {{count}} requests', {
                count: row.unpriced_calls,
              })}
            </span>
          )}
          <StatusBadge
            variant={row.price_type === 'call' ? 'info' : 'neutral'}
            label={priceTypeLabel(t, row.price_type)}
          />
        </div>
      ),
    },
    {
      id: 'input_cost',
      header: t('Input'),
      cell: (row) => (
        <div className='flex flex-col'>
          <span>{formatCNY(row.input_cost)}</span>
          <span className='text-muted-foreground text-xs'>
            {formatTokens(row.input_tokens, locale)}
          </span>
        </div>
      ),
    },
    {
      id: 'output_cost',
      header: t('Output'),
      cell: (row) => (
        <div className='flex flex-col'>
          <span>{formatCNY(row.output_cost)}</span>
          <span className='text-muted-foreground text-xs'>
            {formatTokens(row.output_tokens, locale)}
          </span>
        </div>
      ),
    },
    {
      id: 'cache_read_cost',
      header: t('Cache read'),
      cell: (row) => (
        <div className='flex flex-col'>
          <span>{formatCNY(row.cache_read_cost)}</span>
          <span className='text-muted-foreground text-xs'>
            {formatTokens(row.cache_read_tokens, locale)}
          </span>
        </div>
      ),
    },
    {
      id: 'cache_write_cost',
      header: t('Cache write'),
      cell: (row) => (
        <div className='flex flex-col'>
          <span>{formatCNY(row.cache_write_cost)}</span>
          <span className='text-muted-foreground text-xs'>
            {formatTokens(row.cache_write_tokens, locale)}
          </span>
        </div>
      ),
    },
    {
      id: 'call',
      header: t('Calls'),
      cell: (row) => (row.price_type === 'call' ? String(row.call_count) : '-'),
    },
    {
      id: 'cost',
      header: t('Consumption cost'),
      cell: (row) => <span className='font-medium'>{formatCNY(row.cost)}</span>,
    },
  ]

  return (
    <div className='flex flex-col gap-2'>
      <p className='text-muted-foreground text-sm'>
        {t('Actual per-model consumption and cost (refund deducted)')}
      </p>
      {isLoading ? (
        <LoadingState message={t('Loading fund summary...')} />
      ) : (
        <StaticDataTable
          columns={columns}
          data={rows}
          getRowKey={(row) => row.model_name}
          empty={!isError && rows.length === 0}
          emptyContent={
            <EmptyState
              icon={Coins}
              title={t('No consumption yet')}
              description={t(
                'Per-model consumption cost will appear here after models are used.'
              )}
            />
          }
        />
      )}
    </div>
  )
}
