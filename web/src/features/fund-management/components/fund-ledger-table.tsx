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
import { getRouteApi } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { useMediaQuery } from '@/hooks'
import { useTableUrlState } from '@/hooks/use-table-url-state'
import { createServerError } from '@/lib/server-error-message'

import { getFundEntries } from '../api'
import { ERROR_MESSAGES, getFundEntryTypeOptions } from '../constants'
import { useFundLedgerColumns } from './fund-ledger-columns'
import { useFund } from './fund-provider'

const route = getRouteApi('/_authenticated/fund-management/')

export function FundLedgerTable() {
  const { t } = useTranslation()
  const columns = useFundLedgerColumns()
  const { refreshTrigger } = useFund()
  const isMobile = useMediaQuery('(max-width: 640px)')

  const {
    columnFilters,
    onColumnFiltersChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    search: route.useSearch(),
    navigate: route.useNavigate(),
    pagination: { defaultPage: 1, defaultPageSize: isMobile ? 10 : 20 },
    globalFilter: { enabled: false },
    columnFilters: [
      { columnId: 'entry_type', searchKey: 'type', type: 'array' },
    ],
  })
  const typeFilter =
    (columnFilters.find((filter) => filter.id === 'entry_type')?.value as
      | string[]
      | undefined) ?? []
  const typeFilterValue = typeFilter[0] ?? ''

  const { data, isLoading, isFetching } = useQuery({
    queryKey: [
      'fund-entries',
      pagination.pageIndex + 1,
      pagination.pageSize,
      typeFilterValue,
      refreshTrigger,
    ],
    queryFn: async () => {
      const result = await getFundEntries({
        p: pagination.pageIndex + 1,
        page_size: pagination.pageSize,
        entry_type: typeFilterValue,
      })
      if (!result.success) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_ENTRIES_FAILED))
      }
      return {
        items: result.data?.items || [],
        total: result.data?.total || 0,
      }
    },
    placeholderData: (previousData) => previousData,
  })

  const entries = data?.items || []

  const { table } = useDataTable({
    data: entries,
    columns,
    enableRowSelection: false,
    getRowId: (row) => String(row.id),
    columnFilters,
    pagination,
    onPaginationChange,
    onColumnFiltersChange,
    manualPagination: true,
    manualFiltering: true,
    totalCount: data?.total || 0,
    ensurePageInRange,
  })

  const entryTypeOptions = getFundEntryTypeOptions(t)

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={isLoading}
      isFetching={isFetching}
      fixedHeight={false}
      emptyTitle={t('No Fund Entries Found')}
      emptyDescription={t(
        'No fund entries recorded yet. Add profit withdrawals and upstream recharges to track your balance.'
      )}
      skeletonKeyPrefix='fund-entries-skeleton'
      applyHeaderSize
      toolbarProps={{
        filters: [
          {
            columnId: 'entry_type',
            title: t('Type'),
            options: entryTypeOptions,
            singleSelect: true,
          },
        ],
      }}
    />
  )
}
