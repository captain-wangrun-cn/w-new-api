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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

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
  UPSTREAM_QUOTA_MODEL_NAMES,
  type UpstreamQuotaModelType,
} from '@/features/dashboard/lib/upstream-quota-display'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const modelTypes = Object.keys(
  UPSTREAM_QUOTA_MODEL_NAMES
) as UpstreamQuotaModelType[]

export function QuotaDisplayNamesForm(props: { value: string }) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const defaults = useMemo(() => {
    let names: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(props.value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        names = parsed as Record<string, unknown>
      }
    } catch {
      /* Invalid old options fall back to default labels. */
    }
    return {
      names: Object.fromEntries(
        modelTypes.map((key) => [
          key,
          typeof names[key] === 'string' ? names[key] : '',
        ])
      ) as Record<UpstreamQuotaModelType, string>,
    }
  }, [props.value])
  const nameSchema = z
    .string()
    .trim()
    .refine(
      (value) =>
        [...value].length <= 40 &&
        ![...value].some((character) => {
          const code = character.codePointAt(0) ?? 0
          return code < 32 || code === 127
        }),
      t('Invalid upstream quota display names')
    )
  const schema = z.object({
    names: z.record(
      z.enum(
        modelTypes as [UpstreamQuotaModelType, ...UpstreamQuotaModelType[]]
      ),
      nameSchema
    ),
  })
  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm({
      defaultValues: defaults,
      resolver: zodResolver(schema),
      onSubmit: async (data) => {
        const names = Object.fromEntries(
          Object.entries(data.names).filter(([, name]) => name !== '')
        )
        await updateOption.mutateAsync({
          key: 'console_setting.upstream_quota_display_names',
          value: JSON.stringify(names),
        })
      },
    })
  return (
    <Form {...form}>
      <SettingsForm
        onSubmit={(event) => void handleSubmit(event).catch(() => {})}
      >
        <SettingsPageFormActions
          onSave={() => handleSubmit().catch(() => {})}
          onReset={handleReset}
          isSaving={isSubmitting}
          isResetDisabled={!isDirty}
        />
        <div>
          <h3 className='text-sm font-semibold'>
            {t('Quota model display names')}
          </h3>
          <p className='text-muted-foreground mt-1 text-xs'>
            {t(
              'Leave a name blank to use its default. This does not change quota groups.'
            )}
          </p>
        </div>
        {modelTypes.map((key) => (
          <FormField
            key={key}
            control={form.control}
            name={`names.${key}`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t(UPSTREAM_QUOTA_MODEL_NAMES[key])}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder={t(UPSTREAM_QUOTA_MODEL_NAMES[key])}
                    disabled={isSubmitting}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        ))}
      </SettingsForm>
    </Form>
  )
}
