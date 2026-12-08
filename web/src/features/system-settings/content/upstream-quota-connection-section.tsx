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

import { PasswordInput } from '@/components/password-input'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

export function UpstreamQuotaConnectionSection(props: {
  baseURL: string
  refreshSeconds: number
  keyConfigured: boolean
}) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const defaults = useMemo(
    () => ({
      baseURL: props.baseURL,
      refreshSeconds: props.refreshSeconds,
      apiKey: '',
    }),
    [props.baseURL, props.refreshSeconds]
  )
  const schema = z.object({
    baseURL: z
      .string()
      .trim()
      .max(2048)
      .refine((value) => {
        if (!value) return true
        try {
          const url = new URL(value)
          return (
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            !value.includes('?') &&
            !value.includes('#') &&
            /^\/*$/.test(url.pathname)
          )
        } catch {
          return false
        }
      }, t('CPA address must be an HTTP or HTTPS origin without a path or credentials')),
    refreshSeconds: z.number().int().min(60).max(3600),
    apiKey: z
      .string()
      .trim()
      .refine(
        (value) =>
          new TextEncoder().encode(value).length <= 4096 &&
          ![...value].some((char) => {
            const code = char.codePointAt(0) ?? 0
            return code < 32 || code === 127
          }),
        t(
          'CPA management key must be a non-empty single-line value of at most 4096 bytes'
        )
      ),
  })
  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm({
      defaultValues: defaults,
      resolver: zodResolver(schema),
      onSubmit: async (data, changed) => {
        // Save the key last, so it starts using the updated connection settings.
        if ('baseURL' in changed) {
          await updateOption.mutateAsync({
            key: 'console_setting.upstream_quota_base_url',
            value: data.baseURL,
          })
        }
        if ('refreshSeconds' in changed) {
          await updateOption.mutateAsync({
            key: 'console_setting.upstream_quota_refresh_seconds',
            value: data.refreshSeconds,
          })
        }
        if (data.apiKey) {
          await updateOption.mutateAsync({
            key: 'console_setting.upstream_quota_api_key',
            value: data.apiKey,
          })
        }
        // Never retain a saved credential as the form's baseline/reset value.
        data.apiKey = ''
      },
    })
  return (
    <SettingsSection title={t('Upstream quota connection')}>
      <p className='text-muted-foreground text-sm'>
        {t(
          'Configure CPA quota queries here. The management key is encrypted in the database and is never returned to the browser.'
        )}
      </p>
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
          <FormField
            control={form.control}
            name='baseURL'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('CPA management address')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    placeholder='http://172.19.0.1:8317'
                    disabled={isSubmitting}
                    autoComplete='off'
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='apiKey'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('CPA management key')}</FormLabel>
                <FormControl>
                  <PasswordInput
                    {...field}
                    autoComplete='new-password'
                    disabled={isSubmitting}
                    placeholder={t('Leave blank to keep the saved key')}
                  />
                </FormControl>
                <p className='text-muted-foreground text-xs'>
                  {props.keyConfigured
                    ? t('CPA management key configured')
                    : t('CPA management key not configured')}
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='refreshSeconds'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Quota refresh interval (seconds)')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    type='number'
                    min={60}
                    max={3600}
                    step={1}
                    onChange={(event) =>
                      field.onChange(event.target.valueAsNumber)
                    }
                    disabled={isSubmitting}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
