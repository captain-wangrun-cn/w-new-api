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
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { getFundConfig, updateFundConfig } from '../api'
import { ERROR_MESSAGES, FUND_COST_MODE, SUCCESS_MESSAGES } from '../constants'

const COST_MODE_OPTIONS = [
  {
    value: FUND_COST_MODE.UNIT_PRICE,
    labelKey: 'Unit price (¥ per $1 quota)',
  },
  {
    value: FUND_COST_MODE.RATIO,
    labelKey: 'Percent of sale price (%)',
  },
] as const

function getCostConfigSchema(t: (key: string) => string) {
  return z.object({
    cost_mode: z.enum([FUND_COST_MODE.UNIT_PRICE, FUND_COST_MODE.RATIO]),
    cost_unit_price: z.number().min(0, t('Must be a non-negative number')),
    cost_ratio: z
      .number()
      .min(0, t('Must be a non-negative number'))
      .max(100, t('Must be between 0 and 100')),
  })
}

type CostConfigFormValues = {
  cost_mode: (typeof FUND_COST_MODE)[keyof typeof FUND_COST_MODE]
  cost_unit_price: number
  cost_ratio: number
}

export function FundCostConfigCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['fund-config'],
    queryFn: async () => {
      const result = await getFundConfig()
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })

  const form = useForm<CostConfigFormValues>({
    resolver: zodResolver(getCostConfigSchema(t)),
    defaultValues: {
      cost_mode: FUND_COST_MODE.UNIT_PRICE,
      cost_unit_price: 0,
      cost_ratio: 100,
    },
  })

  useEffect(() => {
    if (data) {
      form.reset({
        cost_mode: data.cost_mode as CostConfigFormValues['cost_mode'],
        cost_unit_price: data.cost_unit_price,
        cost_ratio: data.cost_ratio,
      })
    }
  }, [data, form])

  const costMode = useWatch({ control: form.control, name: 'cost_mode' })
  const isSubmitting = form.formState.isSubmitting

  const onSubmit = async (values: CostConfigFormValues) => {
    try {
      const result = await updateFundConfig({
        cost_mode: values.cost_mode,
        cost_unit_price: values.cost_unit_price,
        cost_ratio: values.cost_ratio,
      })
      if (result.success) {
        toast.success(t(SUCCESS_MESSAGES.CONFIG_UPDATED))
        queryClient.invalidateQueries({ queryKey: ['fund-summary'] })
        queryClient.invalidateQueries({ queryKey: ['fund-config'] })
      } else {
        handleServerError(result, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
      }
    } catch (error) {
      handleServerError(error)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Cost Settings')}</CardTitle>
        <CardDescription>
          {t(
            'Defines how consumed quota is converted into upstream cost. Realized profit = income − consumed cost.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className='grid grid-cols-1 gap-4 sm:grid-cols-3 sm:items-end'
          >
            <FormField
              control={form.control}
              name='cost_mode'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Cost mode')}</FormLabel>
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isLoading}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {COST_MODE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {t(option.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t('How the upstream cost price is expressed')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            {costMode === FUND_COST_MODE.UNIT_PRICE ? (
              <FormField
                control={form.control}
                name='cost_unit_price'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Upstream unit price (¥/$)')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type='number'
                        min='0'
                        step='0.01'
                        placeholder={t('e.g. 3.0 means ¥3 per $1 of quota')}
                        onChange={(e) =>
                          field.onChange(Number.parseFloat(e.target.value) || 0)
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      {t('What you actually pay for $1 of upstream quota')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ) : (
              <FormField
                control={form.control}
                name='cost_ratio'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Cost percent of sale price (%)')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type='number'
                        min='0'
                        max='100'
                        step='1'
                        placeholder='70'
                        onChange={(e) =>
                          field.onChange(Number.parseFloat(e.target.value) || 0)
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Upstream cost as a percentage of the CNY sale price per $1 quota'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <Button type='submit' disabled={isLoading || isSubmitting}>
              {isSubmitting ? t('Saving...') : t('Save')}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  )
}
