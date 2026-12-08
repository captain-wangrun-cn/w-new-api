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
import type { Row } from '@tanstack/react-table'
import { Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table/core/row-action-menu'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'

import type { FundEntry } from '../types'
import { useFund } from './fund-provider'

interface FundLedgerRowActionsProps {
  row: Row<FundEntry>
}

export function FundLedgerRowActions(props: FundLedgerRowActionsProps) {
  const { t } = useTranslation()
  const { setOpen, setCurrentRow } = useFund()
  const entry = props.row.original

  return (
    <DataTableRowActionMenu
      ariaLabel={t('Fund entry actions')}
      onOpenChange={(open) => {
        if (open) setCurrentRow(entry)
      }}
    >
      <DropdownMenuItem
        onClick={() => {
          setCurrentRow(entry)
          setOpen('update')
        }}
      >
        <Pencil className='h-4 w-4' />
        {t('Edit')}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant='destructive'
        onClick={() => {
          setCurrentRow(entry)
          setOpen('delete')
        }}
      >
        <Trash2 className='h-4 w-4' />
        {t('Delete')}
      </DropdownMenuItem>
    </DataTableRowActionMenu>
  )
}
