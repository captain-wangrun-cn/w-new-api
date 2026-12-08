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
import dayjs from 'dayjs'
import { TrendingUp } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createServerError } from '@/lib/server-error-message'

import { getFundProfit } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { formatCNY } from '../lib/format'

export function FundProfitRangeCard() {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState(false)
  const [range, setRange] = useState(() => {
    const today = dayjs().format('YYYY-MM-DD')
    return { start: today, end: today }
  })
  const query = useQuery({
    enabled,
    queryKey: ['fund-profit-range', range],
    queryFn: async () => {
      const result = await getFundProfit({
        start: dayjs(range.start).startOf('day').unix(),
        end: dayjs(range.end).endOf('day').unix(),
      })
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })

  if (!enabled) {
    return (
      <section className='rounded-2xl border p-5'>
        <div className='flex items-center gap-3'>
          <TrendingUp className='size-4' aria-hidden='true' />
          <div className='min-w-0'>
            <p className='text-sm font-medium'>
              {t('Profit in a selected period')}
            </p>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Summary aggregation can take a while on large log databases. Load it on demand.'
              )}
            </p>
          </div>
        </div>
        <div className='mt-3'>
          <Button size='sm' variant='outline' onClick={() => setEnabled(true)}>
            {t('Load profit')}
          </Button>
        </div>
      </section>
    )
  }

  const invalid = range.start > range.end
  let result: React.ReactNode = null
  if (invalid) {
    result = (
      <p role='alert' className='text-destructive mt-3 text-xs'>
        {t('The end date must not be before the start date.')}
      </p>
    )
  } else if (query.isPending) {
    result = (
      <p className='text-muted-foreground mt-3 text-sm'>{t('Loading...')}</p>
    )
  } else if (query.isError || !query.data) {
    result = (
      <p role='alert' className='text-destructive mt-3 text-xs'>
        {t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED)}
      </p>
    )
  } else {
    result = (
      <dl className='mt-3 grid gap-3 text-sm sm:grid-cols-3'>
        <div>
          <dt className='text-muted-foreground text-xs'>
            {t('Realized profit')}
          </dt>
          <dd className='mt-1 font-mono text-lg font-semibold tabular-nums'>
            {formatCNY(query.data.realized_profit)}
          </dd>
        </div>
        <div>
          <dt className='text-muted-foreground text-xs'>
            {t('Consumption Cost')}
          </dt>
          <dd className='mt-1 font-mono text-lg font-semibold tabular-nums'>
            {formatCNY(query.data.cost_total)}
          </dd>
        </div>
        <div>
          <dt className='text-muted-foreground text-xs'>{t('Income')}</dt>
          <dd className='mt-1 font-mono text-lg font-semibold tabular-nums'>
            {formatCNY(query.data.income)}
          </dd>
        </div>
      </dl>
    )
  }
  return (
    <section className='rounded-2xl border p-5'>
      <div className='flex flex-wrap items-center gap-2'>
        <TrendingUp className='size-4' aria-hidden='true' />
        <Input
          aria-label={t('From date')}
          type='date'
          className='h-8 w-36'
          value={range.start}
          onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))}
        />
        <span aria-hidden='true'>–</span>
        <Input
          aria-label={t('To date')}
          type='date'
          className='h-8 w-36'
          value={range.end}
          onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))}
        />
      </div>
      {result}
    </section>
  )
}
