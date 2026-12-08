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
import { useState } from 'react'
import { useFieldArray, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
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
import { Textarea } from '@/components/ui/textarea'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { getCurrencyLabel } from '@/lib/currency'
import { getEditableQuotaStep } from '@/lib/format'

import { createLottery } from '../api'
import {
  lotteryFormSchema,
  lotteryFormToInput,
  type LotteryFormValues,
} from '../lib/form'

export function LotteryCreateDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [defaultValues] = useState<LotteryFormValues>(() => ({
    name: '',
    description: '',
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 86400000),
    guaranteedWin: false,
    ticketAmount: 0,
    minUsedAmount: 0,
    minRecentUsedAmount: 0,
    recentWindowValue: 24,
    recentWindowUnit: 'hours',
    bypassUsageForNewUsers: false,
    prizes: [{ name: '', amount: 1, quantity: 10, probability: 10 }],
  }))
  const form = useForm<LotteryFormValues>({
    resolver: zodResolver(lotteryFormSchema),
    defaultValues,
  })
  const fields = useFieldArray({ control: form.control, name: 'prizes' })
  const guaranteedWin = useWatch({
    control: form.control,
    name: 'guaranteedWin',
  })
  const create = useMutation({
    mutationFn: createLottery,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['lotteries'] })
      props.onOpenChange(false)
    },
  })
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Create lottery')}
      description={t(
        'Each account can draw once per activity. A ticket price of 0 is free.'
      )}
    >
      <Form {...form}>
        <form
          className='space-y-4'
          onSubmit={form.handleSubmit((values) =>
            create.mutate(lotteryFormToInput(values))
          )}
        >
          <FormField
            control={form.control}
            name='name'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Activity name')}</FormLabel>
                <FormControl>
                  <Input maxLength={100} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='description'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Description')}</FormLabel>
                <FormControl>
                  <Textarea maxLength={2000} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className='grid gap-4 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='startsAt'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Lottery start time')}</FormLabel>
                  <div role='group' aria-label={t('Lottery start time')}>
                    <DateTimePicker
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={t('Lottery start time')}
                    />
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='endsAt'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Lottery end time')}</FormLabel>
                  <div role='group' aria-label={t('Lottery end time')}>
                    <DateTimePicker
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={t('Lottery end time')}
                    />
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Times use your local timezone. The server enforces the activity period.'
            )}
          </p>
          <FormField
            control={form.control}
            name='guaranteedWin'
            render={({ field }) => (
              <SettingsSwitchField
                controlId='lottery-guaranteed-win'
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={create.isPending}
                label={t('100% winning')}
                description={t(
                  'Every draw wins while prizes remain. Available prizes are selected by their relative weights. When all prizes are claimed, drawing stops without using an attempt.'
                )}
              />
            )}
          />
          <FormField
            control={form.control}
            name='ticketAmount'
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {t('Ticket price')} ({getCurrencyLabel()})
                </FormLabel>
                <FormControl>
                  <Input
                    type='number'
                    min={0}
                    step={getEditableQuotaStep()}
                    value={field.value}
                    onChange={(event) =>
                      field.onChange(Number(event.target.value))
                    }
                  />
                </FormControl>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Balance is charged for every draw, including no-win results. Set 0 to make drawing free.'
                  )}
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='minUsedAmount'
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {t('Minimum total usage required')} ({getCurrencyLabel()})
                </FormLabel>
                <FormControl>
                  <Input
                    type='number'
                    min={0}
                    step={getEditableQuotaStep()}
                    value={field.value}
                    onChange={(event) =>
                      field.onChange(Number(event.target.value))
                    }
                  />
                </FormControl>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'User total usage must exceed this amount to draw. Set 0 for no requirement.'
                  )}
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className='space-y-3 rounded-lg border p-3'>
            <FormField
              control={form.control}
              name='minRecentUsedAmount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Minimum recent usage required')} ({getCurrencyLabel()})
                  </FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={0}
                      step={getEditableQuotaStep()}
                      value={field.value}
                      onChange={(event) =>
                        field.onChange(Number(event.target.value))
                      }
                    />
                  </FormControl>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'User net usage in the recent period must reach this amount to draw. Set 0 for no requirement.'
                    )}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className='grid gap-3 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='recentWindowValue'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Recent duration')}</FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={1}
                        step={1}
                        value={field.value}
                        onChange={(event) =>
                          field.onChange(Number(event.target.value))
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='recentWindowUnit'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Time unit')}</FormLabel>
                    <Select
                      value={field.value}
                      onValueChange={(value) => {
                        if (
                          value === 'minutes' ||
                          value === 'hours' ||
                          value === 'days'
                        ) {
                          field.onChange(value)
                        }
                      }}
                      items={[
                        { value: 'minutes', label: t('Minutes') },
                        { value: 'hours', label: t('Hours') },
                        { value: 'days', label: t('Days') },
                      ]}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value='minutes'>{t('Minutes')}</SelectItem>
                        <SelectItem value='hours'>{t('Hours')}</SelectItem>
                        <SelectItem value='days'>{t('Days')}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name='bypassUsageForNewUsers'
              render={({ field }) => (
                <SettingsSwitchField
                  controlId='lottery-bypass-usage-new-users'
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={create.isPending}
                  label={t('Allow newly registered users without usage')}
                  description={t(
                    'When enabled, accounts registered for less than the configured recent duration bypass the usage requirement.'
                  )}
                />
              )}
            />
          </div>
          <div className='space-y-3'>
            {fields.fields.map((item, index) => (
              <fieldset
                key={item.id}
                className='space-y-3 rounded-lg border p-3'
              >
                <legend className='px-1 text-sm font-medium'>
                  {t('Prize')} {index + 1}
                </legend>
                <FormField
                  control={form.control}
                  name={`prizes.${index}.name`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Prize name')}</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className='grid gap-3 sm:grid-cols-3'>
                  <FormField
                    control={form.control}
                    name={`prizes.${index}.amount`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Prize balance')} ({getCurrencyLabel()})
                        </FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={getEditableQuotaStep()}
                            step={getEditableQuotaStep()}
                            value={field.value}
                            onChange={(event) =>
                              field.onChange(Number(event.target.value))
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`prizes.${index}.quantity`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Prize quantity')}</FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={1}
                            max={1000000}
                            step={1}
                            value={field.value}
                            onChange={(event) =>
                              field.onChange(Number(event.target.value))
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`prizes.${index}.probability`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {guaranteedWin
                            ? t('Prize weight')
                            : `${t('Winning probability')} (%)`}
                        </FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={0.01}
                            max={100}
                            step={0.01}
                            value={field.value}
                            onChange={(event) =>
                              field.onChange(Number(event.target.value))
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                {fields.fields.length > 1 && (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    onClick={() => fields.remove(index)}
                  >
                    {t('Remove prize')}
                  </Button>
                )}
              </fieldset>
            ))}
          </div>
          {form.formState.errors.prizes?.root?.message && (
            <p role='alert' className='text-destructive text-sm'>
              {t(form.formState.errors.prizes.root.message)}
            </p>
          )}
          {form.formState.errors.prizes?.message && (
            <p role='alert' className='text-destructive text-sm'>
              {t(form.formState.errors.prizes.message)}
            </p>
          )}
          <p className='text-muted-foreground text-xs'>
            {t(
              guaranteedWin
                ? 'Prize settings cannot be changed after creation.'
                : 'Unassigned probability and sold-out prizes result in no win. Prize settings cannot be changed after creation.'
            )}
          </p>
          <div className='flex flex-wrap justify-between gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={fields.fields.length >= 20 || create.isPending}
              onClick={() =>
                fields.append({
                  name: '',
                  amount: 1,
                  quantity: 10,
                  probability: 10,
                })
              }
            >
              {t('Add prize')}
            </Button>
            <Button type='submit' disabled={create.isPending}>
              {t(create.isPending ? 'Creating...' : 'Create lottery')}
            </Button>
          </div>
        </form>
      </Form>
    </Dialog>
  )
}
