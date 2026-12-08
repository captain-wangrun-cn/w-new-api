import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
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
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { updateFundConfig } from '../api'
import { fundUpstreamConversionSchema } from '../lib/fund-upstream-conversion'
import type { FundConfig, FundUpstreamConversion } from '../types'

export function FundUpstreamConversionDialog(props: {
  name: string
  config: FundConfig
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const form = useForm<FundUpstreamConversion>({
    resolver: zodResolver(fundUpstreamConversionSchema),
    defaultValues: props.config.upstream_conversions?.[props.name] ?? {
      target_currency: 'cny',
      rate: 1,
      source_units_per_credit: 1,
    },
  })
  const values = useWatch({ control: form.control })
  let cnyPerCredit = (values.rate ?? 0) * (values.source_units_per_credit ?? 0)
  if (values.target_currency === 'site_currency') {
    cnyPerCredit *=
      (props.config.sale_unit_price ?? 0) /
      (props.config.site_units_per_credit ?? 1)
  }
  const siteConversionUnavailable =
    values.target_currency === 'site_currency' &&
    (!(props.config.sale_unit_price > 0) ||
      !(
        props.config.site_units_per_credit &&
        props.config.site_units_per_credit > 0
      ))
  const save = useMutation({
    mutationFn: async (value: FundUpstreamConversion | null) => {
      const conversions = { ...props.config.upstream_conversions }
      if (value) conversions[props.name] = value
      else delete conversions[props.name]
      const result = await updateFundConfig({
        upstream_conversions: conversions,
      })
      if (!result.success) {
        throw createServerError(
          result,
          t('Invalid upstream currency conversion')
        )
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['fund-config'] })
      toast.success(t('Conversion saved'))
      props.onClose()
    },
    onError: (error) => handleServerError(error),
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      title={t('Upstream currency conversion')}
      description={props.name}
    >
      <form
        className='flex flex-col gap-4'
        onSubmit={form.handleSubmit((value) => save.mutate(value))}
      >
        <p className='text-muted-foreground text-sm'>
          {t(
            'Set how many upstream coins one API pricing credit represents, then how much one upstream coin is worth. Saved costs are always normalized to CNY.'
          )}
        </p>
        <div className='flex flex-col gap-2'>
          <Label htmlFor='fund-conversion-units'>
            {t('Upstream coins per pricing credit')}
          </Label>
          <Input
            id='fund-conversion-units'
            type='number'
            min='0.00000001'
            step='any'
            {...form.register('source_units_per_credit', {
              valueAsNumber: true,
            })}
            aria-invalid={!!form.formState.errors.source_units_per_credit}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'For example: 1 upstream pricing credit = 100 upstream coins. Use 1 if prices already use upstream coins.'
            )}
          </p>
        </div>
        <div className='flex flex-col gap-2'>
          <Label htmlFor='fund-conversion-currency'>{t('Convert to')}</Label>
          <Controller
            control={form.control}
            name='target_currency'
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(value) => field.onChange(value)}
              >
                <SelectTrigger id='fund-conversion-currency' className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='cny'>{t('Chinese yuan (CNY)')}</SelectItem>
                  <SelectItem value='site_currency'>
                    {t('Our site currency')}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className='flex flex-col gap-2'>
          <Label htmlFor='fund-conversion-rate'>
            {t('Target amount per upstream coin')}
          </Label>
          <Input
            id='fund-conversion-rate'
            type='number'
            min='0.00000001'
            step='any'
            {...form.register('rate', { valueAsNumber: true })}
            aria-invalid={!!form.formState.errors.rate}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Site currency is converted to CNY using this site’s recharge purchase price, not its display-only exchange rate.'
            )}
          </p>
        </div>
        {siteConversionUnavailable && (
          <p role='alert' className='text-destructive text-sm'>
            {t(
              'Configure the site currency purchase price before converting upstream costs'
            )}
          </p>
        )}
        {Number.isFinite(cnyPerCredit) && cnyPerCredit > 0 && (
          <p className='font-mono text-sm'>
            {t(
              'Effective conversion: 1 upstream pricing credit = {{amount}} CNY',
              {
                amount: new Intl.NumberFormat(
                  toIntlLocale(i18n.resolvedLanguage || i18n.language),
                  { maximumSignificantDigits: 12 }
                ).format(cnyPerCredit),
              }
            )}
          </p>
        )}
        {Object.keys(form.formState.errors).length > 0 && (
          <p role='alert' className='text-destructive text-sm'>
            {t('Conversion values must be positive finite numbers.')}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={save.isPending}
            onClick={() => save.mutate(null)}
          >
            {t('Use default conversion')}
          </Button>
          <Button
            type='submit'
            disabled={save.isPending || siteConversionUnavailable}
          >
            {t('Save conversion')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
