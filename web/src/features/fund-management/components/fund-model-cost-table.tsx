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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  useDataTable,
  DataTableBulkActions,
  StaticDataTable,
  type StaticDataTableColumn,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  deleteModelCost,
  deleteModelCosts,
  getModelCosts,
  updateModelCost,
} from '../api'
import {
  ERROR_MESSAGES,
  FUND_MODEL_COST_SOURCE,
  SUCCESS_MESSAGES,
} from '../constants'
import type { FundModelCost, FundModelCostPayload } from '../types'
import { FundModelCostCreateWizard } from './fund-model-cost-create-wizard'
import { FundModelCostEditor } from './fund-model-cost-editor'

const COST_FIELDS = [
  'input_cost',
  'output_cost',
  'cache_read_cost',
  'cache_write_cost',
  'call_cost',
] as const

type CostField = (typeof COST_FIELDS)[number]

function costTypeLabel(priceType: string): string {
  if (priceType === 'expression') return 'Expression'
  if (priceType === 'ratio') return 'Ratio'
  if (priceType === 'call') return 'Per call'
  return 'Per token'
}

function parseCost(value: string): number | null {
  if (value.trim() === '') return 0
  const parsed = Number.parseFloat(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1e7) return null
  return parsed
}

function toPayload(
  row: FundModelCost,
  drafts: Record<string, string>
): FundModelCostPayload | null {
  const payload: FundModelCostPayload = {
    model_name: row.model_name,
    price_type: drafts[`${row.id}:price_type`] ?? row.price_type,
    input_cost: row.input_cost,
    output_cost: row.output_cost,
    cache_read_cost: row.cache_read_cost,
    cache_write_cost: row.cache_write_cost,
    call_cost: row.call_cost,
  }
  let dirty = false
  for (const field of COST_FIELDS) {
    const draft = drafts[`${row.id}:${field}`]
    if (draft === undefined) continue
    const parsed = parseCost(draft)
    if (parsed === null) return null
    payload[field] = parsed
    dirty = true
  }
  const draftType = drafts[`${row.id}:price_type`]
  if (draftType !== undefined && draftType !== row.price_type) dirty = true
  if (!dirty) return null
  return payload
}

export function FundModelCostTable() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editModel, setEditModel] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [addWizardOpen, setAddWizardOpen] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const costsQuery = useQuery({
    queryKey: ['fund-model-costs'],
    queryFn: async () => {
      const result = await getModelCosts()
      if (!result.success || !result.data) {
        throw createServerError(
          result,
          t(ERROR_MESSAGES.LOAD_MODEL_COSTS_FAILED)
        )
      }
      return result.data
    },
  })

  const invalidateCosts = () => {
    queryClient.invalidateQueries({ queryKey: ['fund-model-costs'] })
    queryClient.invalidateQueries({ queryKey: ['fund-summary'] })
  }

  const updateMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: number
      payload: FundModelCostPayload
    }) => {
      const result = await updateModelCost(id, payload)
      if (!result.success) {
        throw createServerError(
          result,
          t(ERROR_MESSAGES.UPDATE_MODEL_COST_FAILED)
        )
      }
      return result
    },
    onSuccess: (_result, variables) => {
      toast.success(t(SUCCESS_MESSAGES.MODEL_COST_UPDATED))
      setDrafts((prev) => {
        const next = { ...prev }
        for (const key of Object.keys(next)) {
          if (key.startsWith(`${variables.id}:`)) delete next[key]
        }
        return next
      })
      invalidateCosts()
    },
    onError: (error) => handleServerError(error),
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const result = await deleteModelCost(id)
      if (!result.success) {
        throw createServerError(
          result,
          t(ERROR_MESSAGES.DELETE_MODEL_COST_FAILED)
        )
      }
      return result
    },
    onSuccess: () => {
      toast.success(t(SUCCESS_MESSAGES.MODEL_COST_DELETED))
      invalidateCosts()
    },
    onError: (error) => handleServerError(error),
  })

  const batchDelete = useMutation({
    mutationFn: async (ids: number[]) => {
      const result = await deleteModelCosts(ids)
      if (!result.success || !result.data) {
        throw createServerError(
          result,
          t(ERROR_MESSAGES.DELETE_MODEL_COST_FAILED)
        )
      }
      return result.data.deleted
    },
    onSuccess: (deleted) => {
      toast.success(t('Deleted {{count}} model costs', { count: deleted }))
      setSelectedIds([])
      setConfirmDelete(false)
      invalidateCosts()
    },
    onError: (error) => handleServerError(error),
  })

  const costs: FundModelCost[] = costsQuery.data ?? []
  const selectedCosts = costs.filter((cost) => selectedIds.includes(cost.id))
  const { table: selectionTable } = useDataTable({
    data: costs,
    columns: [],
    getRowId: (row) => String(row.id),
    withPaginationRowModel: false,
    rowSelection: Object.fromEntries(
      selectedIds.map((id) => [String(id), true])
    ),
    onRowSelectionChange: (updater) => {
      setSelectedIds((prev) => {
        const previous = Object.fromEntries(
          prev.map((id) => [String(id), true])
        )
        const next = typeof updater === 'function' ? updater(previous) : updater
        return Object.keys(next)
          .filter((id) => next[id])
          .map(Number)
      })
    },
  })
  const sourceLabel = new Map<string, string>([
    [FUND_MODEL_COST_SOURCE.MANUAL, t('Manual')],
    [FUND_MODEL_COST_SOURCE.UPSTREAM, t('Upstream')],
  ])

  const renderCostInput = (row: FundModelCost, field: CostField) => {
    if (row.price_type === 'expression' || row.price_type === 'ratio') {
      return <span className='text-muted-foreground'>—</span>
    }
    if (row.price_type === 'call' && field !== 'call_cost') {
      return <span className='text-muted-foreground/50'>-</span>
    }
    if (row.price_type === 'token' && field === 'call_cost') {
      return <span className='text-muted-foreground/50'>-</span>
    }
    const key = `${row.id}:${field}`
    return (
      <Input
        type='number'
        min='0'
        step='0.0001'
        className='h-8 w-24'
        value={drafts[key] ?? String(row[field])}
        onChange={(event) =>
          setDrafts((prev) => ({ ...prev, [key]: event.target.value }))
        }
        onBlur={() => {
          const payload = toPayload(row, drafts)
          if (payload) updateMutation.mutate({ id: row.id, payload })
        }}
      />
    )
  }

  const columns: StaticDataTableColumn<FundModelCost>[] = [
    {
      id: 'selection',
      header: (
        <Checkbox
          aria-label={t('Select all model costs')}
          disabled={costs.length === 0 || batchDelete.isPending}
          checked={costs.length > 0 && selectedCosts.length === costs.length}
          onCheckedChange={(checked) =>
            setSelectedIds(checked ? costs.map((cost) => cost.id) : [])
          }
        />
      ),
      cell: (row) => (
        <Checkbox
          aria-label={t('Select model cost: {{name}}', {
            name: row.model_name,
          })}
          disabled={batchDelete.isPending}
          checked={selectedIds.includes(row.id)}
          onCheckedChange={(checked) =>
            setSelectedIds((prev) =>
              checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)
            )
          }
        />
      ),
    },
    {
      id: 'model_name',
      header: t('Model'),
      cell: (row) => (
        <Button variant='link' onClick={() => setEditModel(row.model_name)}>
          {row.model_name}
        </Button>
      ),
    },
    {
      id: 'price_type',
      header: t('Type'),
      cell: (row) => (
        <StatusBadge
          variant={row.price_type === 'call' ? 'info' : 'neutral'}
          label={t(costTypeLabel(row.price_type))}
        />
      ),
    },
    {
      id: 'input_cost',
      header: t('Input (¥/1M)'),
      cell: (row) => renderCostInput(row, 'input_cost'),
    },
    {
      id: 'output_cost',
      header: t('Output (¥/1M)'),
      cell: (row) => renderCostInput(row, 'output_cost'),
    },
    {
      id: 'cache_read_cost',
      header: t('Cache read (¥/1M)'),
      cell: (row) => renderCostInput(row, 'cache_read_cost'),
    },
    {
      id: 'cache_write_cost',
      header: t('Cache write (¥/1M)'),
      cell: (row) => renderCostInput(row, 'cache_write_cost'),
    },
    {
      id: 'call_cost',
      header: t('Per call (¥)'),
      cell: (row) => renderCostInput(row, 'call_cost'),
    },
    {
      id: 'source',
      header: t('Source'),
      cell: (row) => (
        <StatusBadge
          variant={
            row.source === FUND_MODEL_COST_SOURCE.UPSTREAM ? 'info' : 'neutral'
          }
          label={sourceLabel.get(row.source) ?? row.source}
        />
      ),
    },
    {
      id: 'update_time',
      header: t('Updated At'),
      cell: (row) => (
        <span className='text-muted-foreground text-xs whitespace-nowrap'>
          {formatTimestampToDate(row.update_time)}
        </span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: (row) => (
        <Button
          variant='ghost'
          size='icon'
          className='h-8 w-8'
          aria-label={t('Delete model cost')}
          onClick={() => deleteMutation.mutate(row.id)}
        >
          <Trash2 className='text-destructive h-4 w-4' />
        </Button>
      ),
    },
  ]

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3'>
        <div>
          <h3 className='font-medium'>{t('Add model costs')}</h3>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Select one or more models, set their costs, and review before saving.'
            )}
          </p>
        </div>
        <Button onClick={() => setAddWizardOpen(true)}>
          <Plus className='h-4 w-4' />
          {t('Add model costs')}
        </Button>
      </div>
      <FundModelCostCreateWizard
        open={addWizardOpen}
        onOpenChange={setAddWizardOpen}
      />

      {editModel && (
        <Dialog
          open
          title={t('Model cost')}
          description={editModel}
          onOpenChange={(open) => {
            if (!open) setEditModel(null)
          }}
          contentClassName='sm:max-w-4xl'
        >
          <div className='flex h-[70vh] min-h-0 flex-col'>
            <FundModelCostEditor modelName={editModel} />
          </div>
        </Dialog>
      )}
      <DataTableBulkActions
        table={selectionTable}
        entityName={t('Model Costs')}
        placement='inline'
      >
        <Button
          variant='destructive'
          disabled={batchDelete.isPending}
          onClick={() => setConfirmDelete(true)}
        >
          {t('Delete selected ({{count}})', { count: selectedCosts.length })}
        </Button>
      </DataTableBulkActions>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('Delete selected model costs')}
        desc={t(
          'Delete {{count}} selected model costs? Models will use the global default cost afterward.',
          { count: selectedCosts.length }
        )}
        destructive
        confirmText={t('Delete')}
        isLoading={batchDelete.isPending}
        handleConfirm={() =>
          batchDelete.mutate(selectedCosts.map((cost) => cost.id))
        }
      />
      {costsQuery.isLoading ? (
        <LoadingState message={t('Loading model costs...')} />
      ) : (
        <StaticDataTable
          columns={columns}
          data={costs}
          getRowKey={(row) => row.id}
          empty={costs.length === 0}
          emptyContent={
            <EmptyState
              title={t('No model costs')}
              description={t(
                'Add a model cost manually or fetch prices from an upstream channel.'
              )}
            />
          }
        />
      )}
    </div>
  )
}
