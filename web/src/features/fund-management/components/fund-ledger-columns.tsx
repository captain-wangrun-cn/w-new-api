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
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { formatTimestampToDate } from '@/lib/format'

import { getFundEntryTypeConfig } from '../constants'
import { formatFundEntryAmount } from '../lib/format'
import type { FundEntry } from '../types'
import { FundLedgerRowActions } from './fund-ledger-row-actions'

function amountCellClassName(direction: 1 | -1 | 0): string {
  if (direction === 1) {
    return 'font-medium text-emerald-600 dark:text-emerald-400'
  }
  if (direction === -1) {
    return 'font-medium text-red-600 dark:text-red-400'
  }
  return 'font-medium'
}

export function useFundLedgerColumns(): ColumnDef<FundEntry>[] {
  const { t } = useTranslation()
  return [
    {
      accessorKey: 'id',
      header: t('ID'),
      meta: { mobileHidden: true },
      cell: ({ row }) => (
        <TableId value={row.getValue('id') as number} className='w-[60px]' />
      ),
      size: 80,
    },
    {
      accessorKey: 'entry_type',
      header: t('Type'),
      meta: { mobileTitle: true },
      cell: ({ row }) => {
        const config = getFundEntryTypeConfig(row.original.entry_type)
        if (!config) {
          return <span>{row.original.entry_type}</span>
        }
        return (
          <StatusBadge variant={config.variant} label={t(config.labelKey)} />
        )
      },
    },
    {
      accessorKey: 'amount',
      header: t('Amount (CNY)'),
      cell: ({ row }) => {
        const config = getFundEntryTypeConfig(row.original.entry_type)
        const direction = config?.direction ?? 0
        return (
          <span className={amountCellClassName(direction)}>
            {formatFundEntryAmount(row.original.amount, direction)}
          </span>
        )
      },
    },
    {
      accessorKey: 'note',
      header: t('Note'),
      meta: { mobileHidden: true },
      cell: ({ row }) => {
        const note = row.original.note
        return note ? (
          <span className='text-muted-foreground'>{note}</span>
        ) : (
          <span className='text-muted-foreground/50'>-</span>
        )
      },
    },
    {
      accessorKey: 'create_time',
      header: t('Recorded At'),
      meta: { mobileHidden: true },
      cell: ({ row }) => (
        <span className='whitespace-nowrap'>
          {formatTimestampToDate(row.original.create_time)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => <FundLedgerRowActions row={row} />,
      size: 60,
    },
  ]
}
