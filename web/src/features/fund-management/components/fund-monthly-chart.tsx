import { VChart } from '@visactor/react-vchart'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useThemeColor } from '@/lib/theme-color'
import { useChartTheme } from '@/lib/use-chart-theme'
import { VCHART_OPTION } from '@/lib/vchart'

import { formatCNY } from '../lib/format'
import type { FundMonthlyRow } from '../types'

interface FundMonthlyChartProps {
  rows: FundMonthlyRow[]
  loading: boolean
  error: boolean
  showTable?: boolean
  showHeader?: boolean
  title?: string
}

export function FundMonthlyChart(props: FundMonthlyChartProps) {
  const { t } = useTranslation()
  const { resolvedTheme, themeReady } = useChartTheme()
  const textColor = useThemeColor('--foreground')
  const series = [t('Income'), t('Consumption cost'), t('Monthly profit')]
  const columns: StaticDataTableColumn<FundMonthlyRow>[] = [
    { id: 'month', header: t('Month'), cell: (row) => row.month },
    { id: 'income', header: t('Income'), cell: (row) => formatCNY(row.income) },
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
  const values = props.rows.flatMap((row) => [
    { month: row.month, series: series[0], value: row.income },
    { month: row.month, series: series[1], value: row.cost },
    { month: row.month, series: series[2], value: row.profit },
  ])
  const spec = {
    type: 'line',
    data: [{ id: 'fundMonthly', values }],
    xField: 'month',
    yField: ['value'],
    seriesField: 'series',
    legends: { visible: true, orient: 'bottom' },
    axes: [
      { orient: 'bottom', type: 'band' },
      {
        orient: 'left',
        type: 'linear',
        label: { formatMethod: (value: number) => `¥${value}` },
      },
    ],
    line: { style: { lineWidth: 2.5, curveType: 'monotone' } },
    tooltip: {
      dimension: {
        content: [
          {
            key: (datum: Record<string, unknown>) => String(datum.series ?? ''),
            value: (datum: Record<string, unknown>) =>
              formatCNY(Number(datum.value) || 0),
          },
        ],
      },
    },
    color: {
      specified: Object.fromEntries(
        series.map((name, index) => [
          name,
          ['#2f8f9d', '#b85842', '#2f765b'][index],
        ])
      ),
    },
    background: { fill: 'transparent' },
    animation: false,
    theme: resolvedTheme === 'dark' ? 'dark' : 'light',
  }
  let content
  if (props.loading || !themeReady || textColor === undefined) {
    content = <LoadingState message={t('Loading fund summary...')} />
  } else if (props.error) {
    content = (
      <EmptyState
        title={t('Failed to load')}
        description={t('Please try again later.')}
      />
    )
  } else if (props.rows.length === 0) {
    content = (
      <EmptyState
        title={t('No monthly data')}
        description={t(
          'Monthly income, consumption and profit will appear here.'
        )}
      />
    )
  } else {
    const description = props.rows
      .map(
        (row) =>
          `${row.month}: ${series[0]} ${formatCNY(row.income)}, ${series[1]} ${formatCNY(row.cost)}, ${series[2]} ${formatCNY(row.profit)}`
      )
      .join('; ')
    content = (
      <div
        role='img'
        aria-label={`${t('Monthly income, consumption cost, and profit trend')}. ${description}`}
        className='h-64 min-w-0 sm:h-80'
      >
        <VChart spec={spec} option={VCHART_OPTION} />
      </div>
    )
  }

  return (
    <Card className='rounded-2xl'>
      {props.showHeader && (
        <CardHeader>
          <CardTitle>{props.title ?? t('Monthly cash flow')}</CardTitle>
          <CardDescription>
            {t(
              'Monthly profit only counts recharge income minus consumption cost; manual entries are excluded.'
            )}
          </CardDescription>
        </CardHeader>
      )}
      <CardContent className='flex flex-col gap-3'>
        {content}
        {props.showTable && !props.loading && (
          <StaticDataTable
            columns={columns}
            data={props.rows}
            getRowKey={(row) => row.month}
            empty={!props.error && props.rows.length === 0}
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
      </CardContent>
    </Card>
  )
}
