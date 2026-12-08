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
import { useEffect } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { handleServerError } from '@/lib/handle-server-error'

import { createFundEntry, updateFundEntry } from '../api'
import {
  FUND_ENTRY_TYPE,
  SUCCESS_MESSAGES,
  getFundEntryTypeOptions,
} from '../constants'
import {
  FUND_ENTRY_FORM_DEFAULT_VALUES,
  getFundEntryFormSchema,
  transformEntryToFormDefaults,
  transformFormDataToPayload,
  type FundEntryFormValues,
} from '../lib/fund-form'
import type { FundEntry } from '../types'
import { useFund } from './fund-provider'

type FundMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: FundEntry
}

export function FundMutateDrawer(props: FundMutateDrawerProps) {
  const { t } = useTranslation()
  const { triggerRefresh } = useFund()
  const isUpdate = !!props.currentRow

  const form = useForm<FundEntryFormValues>({
    resolver: zodResolver(getFundEntryFormSchema(t)),
    defaultValues: FUND_ENTRY_FORM_DEFAULT_VALUES,
  })

  useEffect(() => {
    if (!props.open) {
      return
    }
    if (isUpdate && props.currentRow) {
      form.reset(transformEntryToFormDefaults(props.currentRow))
    } else {
      form.reset(FUND_ENTRY_FORM_DEFAULT_VALUES)
    }
  }, [props.open, isUpdate, props.currentRow, form])

  const entryType = useWatch({ control: form.control, name: 'entry_type' })
  const isAdjustment = entryType === FUND_ENTRY_TYPE.ADJUSTMENT
  const isSubmitting = form.formState.isSubmitting

  const onSubmit = async (data: FundEntryFormValues) => {
    try {
      const payload = transformFormDataToPayload(data)
      if (isUpdate) {
        if (!props.currentRow) {
          return
        }
        const result = await updateFundEntry(props.currentRow.id, payload)
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.ENTRY_UPDATED))
          props.onOpenChange(false)
          triggerRefresh()
        } else {
          handleServerError(result)
        }
      } else {
        const result = await createFundEntry(payload)
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.ENTRY_CREATED))
          props.onOpenChange(false)
          triggerRefresh()
        } else {
          handleServerError(result)
        }
      }
    } catch (error) {
      handleServerError(error)
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={(v) => {
        props.onOpenChange(v)
        if (!v) {
          form.reset()
        }
      }}
    >
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[520px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update Fund Entry') : t('Add Fund Entry')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Record profit withdrawals, upstream recharges, extra income or reconciliation adjustments.'
            )}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='fund-entry-form'
            onSubmit={form.handleSubmit(onSubmit)}
            className={sideDrawerFormClassName()}
          >
            <fieldset disabled={isSubmitting} className='contents'>
              <SideDrawerSection>
                <FormField
                  control={form.control}
                  name='entry_type'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Type')}</FormLabel>
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {getFundEntryTypeOptions(t).map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {t('What kind of cash flow this entry records')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Amount (CNY)')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          step='0.01'
                          placeholder={
                            isAdjustment
                              ? t('Positive or negative, not zero')
                              : t('Enter the amount in CNY')
                          }
                          onChange={(e) =>
                            field.onChange(
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {isAdjustment
                          ? t(
                              'Adjustment can be positive or negative to reconcile the balance'
                            )
                          : t(
                              'Stored as a positive number; the direction comes from the type'
                            )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='create_time'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Recorded At')}</FormLabel>
                      <FormControl>
                        <DateTimePicker
                          value={field.value}
                          onChange={field.onChange}
                          placeholder={t('Defaults to now')}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('When the money actually moved')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='note'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Note')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t('Optional remark')} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </SideDrawerSection>
            </fieldset>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {t('Close')}
          </SheetClose>
          <Button form='fund-entry-form' type='submit' disabled={isSubmitting}>
            {isSubmitting ? t('Saving...') : t('Save')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
