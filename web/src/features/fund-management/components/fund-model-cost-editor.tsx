import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCanEditModelPricing } from '@/features/model-pricing/api'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'
import type { BillingUsageSchema } from '@/features/pricing/types'
import { TaskUsagePricingEditor } from '@/features/system-settings/models/task-usage-pricing-editor'
import { TieredPricingEditor } from '@/features/system-settings/models/tiered-pricing-editor'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { createModelCost, getModelCosts, updateModelCost } from '../api'

const schema = z.object({
  mode: z.enum(['token', 'call', 'expression', 'ratio']),
  input: z.number().min(0).max(1e7),
  output: z.number().min(0).max(1e7),
  cacheRead: z.number().min(0).max(1e7),
  cacheWrite: z.number().min(0).max(1e7),
  call: z.number().min(0).max(1e7),
  multiplier: z.number().min(0).max(1e7),
  unitCost: z.number().positive().max(1e7),
  expression: z.string(),
  rules: z.string(),
})
type Values = z.infer<typeof schema>
const cny = { label: 'CNY', symbol: '¥', exchangeRate: 1 }

export function FundModelCostEditor(props: {
  modelName: string
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const canEdit = useCanEditModelPricing()
  const client = useQueryClient()
  const query = useQuery({
    enabled: canEdit,
    queryKey: ['fund-model-costs'],
    queryFn: async () => {
      const result = await getModelCosts()
      if (!result.success || !result.data) {
        throw createServerError(result, t('Failed to load model costs'))
      }
      return result.data
    },
  })
  const cost = query.data?.find((item) => item.model_name === props.modelName)
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      mode: 'expression',
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      call: 0,
      multiplier: 1,
      unitCost: 1,
      expression: 'tier("base", p * 0 + c * 0)',
      rules: '',
    },
  })
  const values = useWatch({ control: form.control })
  useEffect(() => {
    if (form.formState.isDirty) return
    const split = splitBillingExprAndRequestRules(
      cost?.billing_expr || 'tier("base", p * 0 + c * 0)'
    )
    form.reset({
      mode: (cost?.price_type as Values['mode']) || 'expression',
      input: cost?.input_cost ?? 0,
      output: cost?.output_cost ?? 0,
      cacheRead: cost?.cache_read_cost ?? 0,
      cacheWrite: cost?.cache_write_cost ?? 0,
      call: cost?.call_cost ?? 0,
      multiplier: cost?.multiplier ?? 1,
      unitCost: cost?.expr_unit_cost || 1,
      expression: split.billingExpr,
      rules: split.requestRuleExpr,
    })
  }, [props.modelName, cost, form])
  useEffect(() => {
    props.onDirtyChange?.(form.formState.isDirty)
  }, [form.formState.isDirty, props])
  const save = useMutation({
    mutationFn: async (draft: Values) => {
      const payload = {
        model_name: props.modelName,
        price_type: draft.mode,
        input_cost: draft.input,
        output_cost: draft.output,
        cache_read_cost: draft.cacheRead,
        cache_write_cost: draft.cacheWrite,
        call_cost: draft.call,
        multiplier: draft.multiplier,
        expr_unit_cost: draft.unitCost,
        billing_expr: combineBillingExpr(draft.expression, draft.rules),
        usage_schema: cost?.usage_schema || '',
      }
      const result = cost
        ? await updateModelCost(cost.id, payload)
        : await createModelCost(payload)
      if (!result.success) {
        throw createServerError(result, t('Failed to save model cost'))
      }
    },
    onSuccess: async () => {
      form.reset(form.getValues())
      await client.invalidateQueries({ queryKey: ['fund-model-costs'] })
      await client.invalidateQueries({ queryKey: ['fund-summary'] })
      toast.success(t('Model cost saved'))
    },
    onError: (error) => handleServerError(error),
  })
  if (!canEdit) {
    return (
      <p className='text-muted-foreground p-4 text-sm'>
        {t('Model costs are managed by a super administrator.')}
      </p>
    )
  }
  if (query.isPending) return <LoadingState />
  if (query.isError) {
    return (
      <ErrorState
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    )
  }
  let usageSchema: BillingUsageSchema | undefined
  try {
    usageSchema = cost?.usage_schema ? JSON.parse(cost.usage_schema) : undefined
  } catch {
    /* Invalid saved schema is rejected by the server. */
  }
  let fields: [keyof Values, string][] = [
    ['input', 'Input cost (CNY/1M tokens)'],
    ['output', 'Output cost (CNY/1M tokens)'],
    ['cacheRead', 'Cache read cost (CNY/1M tokens)'],
    ['cacheWrite', 'Cache write cost (CNY/1M tokens)'],
  ]
  if (values.mode === 'call') fields = [['call', 'Cost per call (CNY)']]
  else if (values.mode === 'ratio') {
    fields = [
      ['input', 'Input ratio'],
      ['output', 'Output ratio'],
      ['cacheRead', 'Cache read ratio'],
      ['cacheWrite', 'Cache write ratio'],
    ]
  }
  return (
    <form
      className='flex min-h-0 flex-1 flex-col'
      onSubmit={form.handleSubmit((draft) => save.mutate(draft))}
    >
      <div className='min-h-0 flex-1 space-y-4 overflow-y-auto p-4'>
        <p className='text-muted-foreground text-sm'>
          {t(
            'Procurement costs are independent of selling prices and are always accounted in CNY.'
          )}
        </p>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Historical requests without cost snapshots use an estimated default cost and are marked as incomplete.'
          )}
        </p>
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label>{t('Cost pricing mode')}</Label>
            <Select
              value={values.mode}
              onValueChange={(value) =>
                form.setValue('mode', value as Values['mode'], {
                  shouldDirty: true,
                })
              }
            >
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='expression'>{t('Expression')}</SelectItem>
                <SelectItem value='ratio'>{t('Ratio')}</SelectItem>
                <SelectItem value='token'>{t('Per token')}</SelectItem>
                <SelectItem value='call'>{t('Per call')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='cost-multiplier'>{t('Cost multiplier')}</Label>
            <Input
              id='cost-multiplier'
              type='number'
              min='0'
              step='any'
              {...form.register('multiplier', { valueAsNumber: true })}
            />
          </div>
        </div>
        {(values.mode === 'expression' || values.mode === 'ratio') && (
          <div className='space-y-1.5'>
            <Label htmlFor='expr-unit-cost'>
              {t('CNY per expression pricing credit')}
            </Label>
            <Input
              id='expr-unit-cost'
              type='number'
              min='0'
              step='any'
              {...form.register('unitCost', { valueAsNumber: true })}
            />
            <p className='text-muted-foreground text-xs'>
              {t(
                'Use 1 when expression coefficients are already in CNY. Upstream expressions keep their original coefficients and use the saved conversion.'
              )}
            </p>
          </div>
        )}
        {values.mode === 'expression' ? (
          <div>
            {usageSchema ? (
              <TaskUsagePricingEditor
                currency={cny}
                usageSchema={usageSchema}
                billingExpr={values.expression ?? ''}
                requestRuleExpr={values.rules ?? ''}
                onBillingExprChange={(v) =>
                  form.setValue('expression', v, { shouldDirty: true })
                }
                onRequestRuleExprChange={(v) =>
                  form.setValue('rules', v, { shouldDirty: true })
                }
              />
            ) : (
              <TieredPricingEditor
                currency={cny}
                modelName={props.modelName}
                billingExpr={values.expression ?? ''}
                requestRuleExpr={values.rules ?? ''}
                onBillingExprChange={(v) =>
                  form.setValue('expression', v, { shouldDirty: true })
                }
                onRequestRuleExprChange={(v) =>
                  form.setValue('rules', v, { shouldDirty: true })
                }
              />
            )}
          </div>
        ) : (
          <div className='grid gap-3 sm:grid-cols-2'>
            {fields.map(([key, label]) => (
              <div key={key} className='space-y-1.5'>
                <Label htmlFor={`cost-${key}`}>{t(label)}</Label>
                <Input
                  id={`cost-${key}`}
                  type='number'
                  min='0'
                  step='any'
                  {...form.register(key as 'input', { valueAsNumber: true })}
                />
              </div>
            ))}
          </div>
        )}
        {Object.keys(form.formState.errors).length > 0 && (
          <p role='alert' className='text-destructive text-sm'>
            {t('Enter valid non-negative cost values.')}
          </p>
        )}
      </div>
      <div className='shrink-0 border-t p-4'>
        <Button type='submit' disabled={save.isPending}>
          {save.isPending ? t('Saving...') : t('Save model cost')}
        </Button>
      </div>
    </form>
  )
}
