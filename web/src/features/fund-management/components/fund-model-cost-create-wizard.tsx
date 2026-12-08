import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getUserModels } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { createModelCost, getModelCosts } from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import type { FundModelCostPayload } from '../types'

type WizardModel = { id: string; name: string }
type CostField =
  | 'input_cost'
  | 'output_cost'
  | 'cache_read_cost'
  | 'cache_write_cost'
  | 'call_cost'

const COST_FIELDS: CostField[] = [
  'input_cost',
  'output_cost',
  'cache_read_cost',
  'cache_write_cost',
  'call_cost',
]

export function FundModelCostCreateWizard(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [step, setStep] = useState(0)
  const [search, setSearch] = useState('')
  const [models, setModels] = useState<WizardModel[]>([])
  const [priceType, setPriceType] = useState('token')
  const [costs, setCosts] = useState<Record<CostField, string>>({
    input_cost: '',
    output_cost: '',
    cache_read_cost: '',
    cache_write_cost: '',
    call_cost: '',
  })
  const [page, setPage] = useState(0)

  const modelQuery = useQuery({
    enabled: props.open,
    queryKey: ['user-models'],
    queryFn: getUserModels,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })
  const existingCostsQuery = useQuery({
    enabled: props.open,
    queryKey: ['fund-model-costs'],
    queryFn: async () => {
      const response = await getModelCosts()
      if (!response.success || !response.data) {
        throw createServerError(
          response,
          t(ERROR_MESSAGES.LOAD_MODEL_COSTS_FAILED)
        )
      }
      return response.data
    },
  })
  const existingCosts = existingCostsQuery.data ?? []
  const availableModels = modelQuery.data?.success
    ? (modelQuery.data.data ?? [])
    : []
  const filteredModels = availableModels.filter((name) =>
    name.toLowerCase().includes(search.trim().toLowerCase())
  )
  const pageSize = 20
  const pageCount = Math.max(1, Math.ceil(filteredModels.length / pageSize))
  const currentPage = Math.min(page, pageCount - 1)
  const visibleModels = filteredModels.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize
  )
  const selectedModels = models.filter((model) => model.name.trim())
  const priceFields =
    priceType === 'call'
      ? (['call_cost'] as CostField[])
      : COST_FIELDS.filter((field) => field !== 'call_cost')

  const toggleModel = (name: string, checked: boolean) => {
    setModels((current) => {
      if (checked) {
        if (current.some((item) => item.name === name)) return current
        return [...current, { id: name, name }]
      }
      return current.filter((item) => item.name !== name)
    })
  }

  const addCustomModel = () => {
    const name = search.trim()
    if (!name || models.some((item) => item.name === name)) return
    setModels((current) => [...current, { id: name, name }])
  }

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!existingCostsQuery.data) {
        throw new Error(t(ERROR_MESSAGES.LOAD_MODEL_COSTS_FAILED))
      }
      const duplicateModels = selectedModels.filter((model) =>
        existingCosts.some((cost) => cost.model_name === model.name.trim())
      )
      if (duplicateModels.length > 0) {
        throw new Error(
          t('Model cost already exists for {{models}}', {
            models: duplicateModels.map((model) => model.name).join(', '),
          })
        )
      }
      const parsedCosts: Partial<Record<CostField, number>> = {}
      for (const field of priceFields) {
        const value = costs[field].trim() === '' ? 0 : Number(costs[field])
        if (!Number.isFinite(value) || value < 0 || value > 1e7) {
          throw new Error(t(ERROR_MESSAGES.CREATE_MODEL_COST_FAILED))
        }
        parsedCosts[field] = value
      }

      for (const model of selectedModels) {
        const payload: FundModelCostPayload = {
          model_name: model.name.trim(),
          price_type: priceType,
          input_cost: parsedCosts.input_cost ?? 0,
          output_cost: parsedCosts.output_cost ?? 0,
          cache_read_cost: parsedCosts.cache_read_cost ?? 0,
          cache_write_cost: parsedCosts.cache_write_cost ?? 0,
          call_cost: parsedCosts.call_cost ?? 0,
        }
        const result = await createModelCost(payload)
        if (!result.success) {
          throw createServerError(
            result,
            t(ERROR_MESSAGES.CREATE_MODEL_COST_FAILED)
          )
        }
      }
    },
    onSuccess: async () => {
      toast.success(t(SUCCESS_MESSAGES.MODEL_COST_CREATED))
      await Promise.all([
        client.invalidateQueries({ queryKey: ['fund-model-costs'] }),
        client.invalidateQueries({ queryKey: ['fund-summary'] }),
      ])
      props.onOpenChange(false)
    },
    onError: handleServerError,
  })

  const reset = () => {
    setStep(0)
    setSearch('')
    setModels([])
    setPriceType('token')
    setCosts({
      input_cost: '',
      output_cost: '',
      cache_read_cost: '',
      cache_write_cost: '',
      call_cost: '',
    })
    setPage(0)
    createMutation.reset()
  }

  const costLabels: Record<CostField, string> = {
    input_cost: 'Input cost (CNY/1M tokens)',
    output_cost: 'Output cost (CNY/1M tokens)',
    cache_read_cost: 'Cache read cost (CNY/1M tokens)',
    cache_write_cost: 'Cache write cost (CNY/1M tokens)',
    call_cost: 'Cost per call (CNY)',
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (createMutation.isPending) return
        if (!open) reset()
        props.onOpenChange(open)
      }}
      title={t('Add model costs')}
      description={t('Select models and set costs, then review before saving.')}
      contentClassName='sm:max-w-4xl'
      contentHeight='min(68vh, 720px)'
      showCloseButton={!createMutation.isPending}
      footer={
        <>
          <div className='text-muted-foreground mr-auto text-sm'>
            {t('{{count}} selected models', { count: selectedModels.length })}
          </div>
          <Button
            variant='outline'
            disabled={createMutation.isPending}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          {step > 0 && step < 2 && (
            <Button
              variant='outline'
              disabled={createMutation.isPending}
              onClick={() => setStep(step - 1)}
            >
              {t('Back')}
            </Button>
          )}
          {step < 2 ? (
            <Button
              disabled={createMutation.isPending || selectedModels.length === 0}
              onClick={() => setStep(step + 1)}
            >
              {t(step === 0 ? 'Configure costs' : 'Review confirmation')}
            </Button>
          ) : (
            <Button
              disabled={createMutation.isPending || selectedModels.length === 0}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending
                ? t('Saving...')
                : t('Add {{count}} models', { count: selectedModels.length })}
            </Button>
          )}
        </>
      }
    >
      <ol
        className='mb-5 grid grid-cols-3 gap-2'
        aria-label={t('Add model steps')}
      >
        {['Select models', 'Set costs', 'Confirm changes'].map(
          (label, index) => (
            <li
              key={label}
              aria-current={step === index ? 'step' : undefined}
              className={
                step === index
                  ? 'border-primary bg-primary/5 rounded-lg border p-2 text-sm font-medium'
                  : 'text-muted-foreground rounded-lg border p-2 text-sm'
              }
            >
              {index + 1}. {t(label)}
            </li>
          )
        )}
      </ol>
      {step === 0 && (
        <div className='space-y-4'>
          <div className='flex flex-wrap gap-2'>
            <Input
              aria-label={t('Search models')}
              placeholder={t('Search models...')}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPage(0)
              }}
            />
            <Button
              variant='outline'
              disabled={
                !search.trim() ||
                models.some((item) => item.name === search.trim())
              }
              onClick={addCustomModel}
            >
              {t('Add custom model')}
            </Button>
          </div>
          <div className='flex flex-wrap gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={visibleModels.length === 0}
              onClick={() =>
                setModels((current) => {
                  const byName = new Map(
                    current.map((model) => [model.name, model])
                  )
                  for (const name of filteredModels) {
                    if (!byName.has(name)) {
                      byName.set(name, { id: name, name })
                    }
                  }
                  return [...byName.values()]
                })
              }
            >
              {t('Select all matching models ({{count}})', {
                count: filteredModels.length,
              })}
            </Button>
            <Button
              variant='ghost'
              size='sm'
              disabled={selectedModels.length === 0}
              onClick={() => setModels([])}
            >
              {t('Clear selection')}
            </Button>
          </div>
          {modelQuery.isPending && (
            <p className='text-muted-foreground text-sm'>
              {t('Loading models...')}
            </p>
          )}
          {modelQuery.isError && (
            <p role='alert' className='text-destructive text-sm'>
              {t('Failed to load models')}
            </p>
          )}
          {!modelQuery.isPending && visibleModels.length > 0 ? (
            <div className='max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2'>
              {visibleModels.map((name) => (
                <label
                  key={name}
                  className='hover:bg-muted/50 flex cursor-pointer items-center gap-2 rounded-md p-2 text-sm'
                >
                  <Checkbox
                    checked={models.some((item) => item.name === name)}
                    onCheckedChange={(checked) =>
                      toggleModel(name, Boolean(checked))
                    }
                  />
                  <span className='font-mono'>{name}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className='text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm'>
              {t(
                'No models match these filters. Adjust the search or add a custom model.'
              )}
            </p>
          )}
          <div className='flex items-center justify-end gap-3 text-sm'>
            <Button
              variant='outline'
              size='sm'
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
            >
              {t('Previous')}
            </Button>
            <span>
              {currentPage + 1} / {pageCount}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={currentPage + 1 >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        </div>
      )}
      {step === 1 && (
        <div className='space-y-4'>
          <p className='text-muted-foreground text-sm'>
            {t('The same cost values will be applied to all selected models.')}
          </p>
          <div className='max-w-sm space-y-1.5'>
            <Label>{t('Price type')}</Label>
            <Select
              value={priceType}
              onValueChange={(value) => setPriceType(value ?? 'token')}
            >
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='token'>{t('Per token')}</SelectItem>
                <SelectItem value='call'>{t('Per call')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            {priceFields.map((field) => (
              <div key={field} className='space-y-1.5'>
                <Label htmlFor={`wizard-${field}`}>
                  {t(costLabels[field])}
                </Label>
                <Input
                  id={`wizard-${field}`}
                  type='number'
                  min='0'
                  step='0.0001'
                  value={costs[field]}
                  onChange={(event) =>
                    setCosts((current) => ({
                      ...current,
                      [field]: event.target.value,
                    }))
                  }
                />
              </div>
            ))}
          </div>
        </div>
      )}
      {step === 2 && (
        <div className='space-y-4'>
          <p className='text-sm'>
            {t(
              'Review model names and costs. These costs are procurement costs only and do not change selling prices.'
            )}
          </p>
          <div className='overflow-x-auto rounded-lg border'>
            <table className='w-full text-sm'>
              <thead className='bg-muted/40'>
                <tr>
                  <th className='p-2 text-left'>{t('Model')}</th>
                  <th className='p-2 text-left'>{t('Price type')}</th>
                  <th className='p-2 text-right'>{t('Cost')}</th>
                </tr>
              </thead>
              <tbody>
                {selectedModels.map((model) => (
                  <tr key={model.id} className='border-t'>
                    <td className='p-2 font-mono'>{model.name}</td>
                    <td className='p-2'>
                      {t(priceType === 'call' ? 'Per call' : 'Per token')}
                    </td>
                    <td className='p-2 text-right font-mono'>
                      {priceFields
                        .map((field) => costs[field] || '0')
                        .join(' / ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  )
}
