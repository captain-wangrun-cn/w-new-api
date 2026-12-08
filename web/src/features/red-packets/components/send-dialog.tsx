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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Coins, Loader2, Send, Sparkles } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { getCurrencyLabel, formatQuotaWithCurrency } from '@/lib/currency'
import {
  getEditableQuotaStep,
  parseQuotaFromDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import { createRedPacket, type RedPacket, type RedPacketType } from '../api'

interface SendRedPacketDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  minAmount: number
  minQuota: number
  maxAmount: number
  maxQuota: number
  maxCount: number
  userQuota?: number
  onCreated: (packet: RedPacket) => Promise<void> | void
}

export function SendRedPacketDialog(props: SendRedPacketDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currencyLabel = getCurrencyLabel()
  const minDisplayAmount = useMemo(() => {
    const fromQuota = quotaUnitsToEditableAmount(props.minQuota)
    return Math.max(props.minAmount, fromQuota > 0 ? fromQuota : 600)
  }, [props.minAmount, props.minQuota])
  const maxDisplayAmount = useMemo(() => {
    const fromQuota = quotaUnitsToEditableAmount(props.maxQuota)
    return Math.max(
      minDisplayAmount,
      props.maxAmount,
      fromQuota > 0 ? fromQuota : 6000
    )
  }, [minDisplayAmount, props.maxAmount, props.maxQuota])

  const schema = useMemo(
    () =>
      z
        .object({
          amount: z.coerce
            .number()
            .finite()
            .min(
              minDisplayAmount,
              t('Minimum red packet amount is {{min}}', {
                min: formatQuotaWithCurrency(props.minQuota),
              })
            )
            .max(
              maxDisplayAmount,
              t('Maximum red packet amount is {{max}}', {
                max: formatQuotaWithCurrency(props.maxQuota),
              })
            ),
          totalCount: z.coerce
            .number()
            .int()
            .min(1, t('At least 1 share is required'))
            .max(
              props.maxCount,
              t('Maximum shares allowed is {{max}}', { max: props.maxCount })
            ),
          type: z.enum(['random', 'fixed']),
          greeting: z
            .string()
            .max(100, t('Greeting cannot exceed 100 characters')),
        })
        .superRefine((values, ctx) => {
          const totalQuota = parseQuotaFromDollars(values.amount)
          if (totalQuota < props.minQuota) {
            ctx.addIssue({
              code: 'custom',
              path: ['amount'],
              message: t('Minimum red packet amount is {{min}}', {
                min: formatQuotaWithCurrency(props.minQuota),
              }),
            })
            return
          }
          if (totalQuota > props.maxQuota) {
            ctx.addIssue({
              code: 'custom',
              path: ['amount'],
              message: t('Maximum red packet amount is {{max}}', {
                max: formatQuotaWithCurrency(props.maxQuota),
              }),
            })
            return
          }
          if (
            props.userQuota !== undefined &&
            totalQuota > props.userQuota
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['amount'],
              message: t('Insufficient balance for this red packet'),
            })
          }
          if (totalQuota < values.totalCount) {
            ctx.addIssue({
              code: 'custom',
              path: ['totalCount'],
              message: t('Total amount is too small for this many shares'),
            })
          }
        }),
    [
      maxDisplayAmount,
      minDisplayAmount,
      props.maxCount,
      props.maxQuota,
      props.minQuota,
      props.userQuota,
      t,
    ]
  )

  type FormValues = z.infer<typeof schema>

  const form = useForm<FormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<FormValues>,
    defaultValues: {
      amount: minDisplayAmount,
      totalCount: Math.min(10, props.maxCount),
      type: 'random',
      greeting: '',
    },
  })

  useEffect(() => {
    if (props.open) {
      form.reset({
        amount: minDisplayAmount,
        totalCount: Math.min(10, props.maxCount),
        type: 'random',
        greeting: '',
      })
    }
  }, [props.open, minDisplayAmount, props.maxCount, form])

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      const totalQuota = parseQuotaFromDollars(values.amount)
      return createRedPacket({
        total_quota: totalQuota,
        total_count: values.totalCount,
        type: values.type as RedPacketType,
        greeting: values.greeting.trim(),
      })
    },
    onSuccess: async (packet) => {
      toast.success(t('Red packet sent!'))
      await queryClient.invalidateQueries({ queryKey: ['red-packets'] })
      props.onOpenChange(false)
      await props.onCreated(packet)
    },
    onError: (error) => {
      handleServerError(error, t('Failed to send red packet'))
    },
  })

  return (
    <Dialog
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!mutation.isPending) {
          props.onOpenChange(nextOpen)
        }
      }}
      title={t('Send Balance Red Packet')}
      description={t(
        'Deducts balance from your wallet. Site-wide daily limit applies.'
      )}
      contentClassName='sm:max-w-md'
    >
      <Form {...form}>
        <form
          className='space-y-4'
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
        >
          <FormField
            control={form.control}
            name='type'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Red packet type')}</FormLabel>
                <FormControl>
                  <ToggleGroup
                    variant='outline'
                    spacing={2}
                    value={[field.value]}
                    onValueChange={(value) => {
                      const next = value.find((item) => item !== field.value)
                      if (next === 'random' || next === 'fixed') {
                        field.onChange(next)
                      }
                    }}
                    className='grid w-full grid-cols-2 gap-2'
                  >
                    <ToggleGroupItem
                      value='random'
                      className='h-10 gap-2 border border-border/80 bg-muted/20 px-3 font-medium text-muted-foreground transition-all hover:bg-muted/50 hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:font-semibold aria-pressed:ring-1 aria-pressed:ring-primary/50 data-pressed:border-primary data-pressed:bg-primary/15 data-pressed:text-primary data-pressed:font-semibold'
                    >
                      <Sparkles className='size-4' />
                      {t('Lucky Random')}
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value='fixed'
                      className='h-10 gap-2 border border-border/80 bg-muted/20 px-3 font-medium text-muted-foreground transition-all hover:bg-muted/50 hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:font-semibold aria-pressed:ring-1 aria-pressed:ring-primary/50 data-pressed:border-primary data-pressed:bg-primary/15 data-pressed:text-primary data-pressed:font-semibold'
                    >
                      <Coins className='size-4' />
                      {t('Equal Split')}
                    </ToggleGroupItem>
                  </ToggleGroup>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className='grid gap-4 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='amount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Total amount')} ({currencyLabel})
                  </FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={minDisplayAmount}
                      max={maxDisplayAmount}
                      step={getEditableQuotaStep()}
                      disabled={mutation.isPending}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Allowed range: {{min}} – {{max}}', {
                      min: formatQuotaWithCurrency(props.minQuota),
                      max: formatQuotaWithCurrency(props.maxQuota),
                    })}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='totalCount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Number of shares')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      max={props.maxCount}
                      step={1}
                      disabled={mutation.isPending}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('1 to {{max}} shares', { max: props.maxCount })}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name='greeting'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Blessing message')}</FormLabel>
                <FormControl>
                  <Input
                    maxLength={100}
                    placeholder={t('Best wishes and good luck!')}
                    disabled={mutation.isPending}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          {props.userQuota !== undefined && (
            <p className='text-muted-foreground text-xs'>
              {t('Available wallet balance')}:{' '}
              <span className='text-foreground font-mono font-medium'>
                {formatQuotaWithCurrency(props.userQuota)}
              </span>
            </p>
          )}

          <div className='flex justify-end gap-2 pt-2'>
            <Button
              type='button'
              variant='outline'
              disabled={mutation.isPending}
              onClick={() => props.onOpenChange(false)}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' disabled={mutation.isPending}>
              {mutation.isPending ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Send className='size-4' />
              )}
              {mutation.isPending ? t('Sending...') : t('Send Red Packet')}
            </Button>
          </div>
        </form>
      </Form>
    </Dialog>
  )
}
