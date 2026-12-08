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
import { useEffect, useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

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
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import {
  SettingsControlGroup,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

// The server never returns the saved secret, so an empty value keeps it and
// only the other settings can be checked here.
const aliyunCaptchaRequiredFields = [
  [
    'AliyunCaptchaPrefix',
    'Instance Prefix is required to enable Aliyun Captcha',
  ],
  ['AliyunCaptchaSceneId', 'Scene ID is required to enable Aliyun Captcha'],
  [
    'AliyunCaptchaAccessKeyId',
    'AccessKey ID is required to enable Aliyun Captcha',
  ],
] as const

const createBotProtectionSchema = (t: (key: string) => string) =>
  z
    .object({
      TurnstileCheckEnabled: z.boolean(),
      TurnstileSiteKey: z.string().optional(),
      TurnstileSecretKey: z.string().optional(),
      AliyunCaptchaCheckEnabled: z.boolean(),
      AliyunCaptchaRegion: z.enum(['cn', 'sgp']),
      AliyunCaptchaPrefix: z.string().optional(),
      AliyunCaptchaSceneId: z.string().optional(),
      AliyunCaptchaAccessKeyId: z.string().optional(),
      AliyunCaptchaAccessKeySecret: z.string().optional(),
    })
    .superRefine((values, ctx) => {
      if (!values.AliyunCaptchaCheckEnabled) return
      for (const [field, message] of aliyunCaptchaRequiredFields) {
        if (!values[field]?.trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: t(message),
          })
        }
      }
    })

type BotProtectionFormValues = z.infer<
  ReturnType<typeof createBotProtectionSchema>
>

type BotProtectionSectionProps = {
  defaultValues: BotProtectionFormValues
}

export function BotProtectionSection(props: BotProtectionSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const schema = useMemo(() => createBotProtectionSchema(t), [t])
  const form = useForm<BotProtectionFormValues>({
    resolver: zodResolver(schema),
    defaultValues: props.defaultValues,
  })

  useEffect(() => {
    form.reset(props.defaultValues)
  }, [props.defaultValues, form])

  const onSubmit = async (data: BotProtectionFormValues) => {
    const updates = Object.entries(data).filter(
      ([key, value]) =>
        value !== props.defaultValues[key as keyof BotProtectionFormValues]
    )
    // The server refuses to enable a provider while the other one is on, so
    // one is turned off before the other is turned on.
    const ordered = [...updates].sort(
      ([, first], [, second]) =>
        Number(first === true) - Number(second === true)
    )
    for (const [key, value] of ordered) {
      await updateOption.mutateAsync({ key, value: value ?? '' })
    }
  }

  // Both providers guard the same pages, so only one of them can be on.
  const enableProvider = (
    name: 'TurnstileCheckEnabled' | 'AliyunCaptchaCheckEnabled',
    checked: boolean
  ) => {
    form.setValue(name, checked, { shouldDirty: true, shouldValidate: true })
    if (!checked) return
    form.setValue(
      name === 'TurnstileCheckEnabled'
        ? 'AliyunCaptchaCheckEnabled'
        : 'TurnstileCheckEnabled',
      false,
      { shouldDirty: true, shouldValidate: true }
    )
  }

  return (
    <SettingsSection title={t('Bot Protection')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)} autoComplete='off'>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Turnstile and Aliyun Captcha guard the same pages and cannot both be enabled. Turning one on turns the other off.'
            )}
          </p>
          <FormField
            control={form.control}
            name='TurnstileCheckEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable Turnstile')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Protect login and registration with Cloudflare Turnstile'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={(checked) =>
                      enableProvider('TurnstileCheckEnabled', checked)
                    }
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <SettingsControlGroup>
            <FormField
              control={form.control}
              name='TurnstileSiteKey'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Site Key')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('Your Turnstile site key')}
                      autoComplete='off'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='TurnstileSecretKey'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Secret Key')}</FormLabel>
                  <FormControl>
                    <Input
                      type='password'
                      placeholder={t('Your Turnstile secret key')}
                      autoComplete='new-password'
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsControlGroup>

          <FormField
            control={form.control}
            name='AliyunCaptchaCheckEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable Aliyun Captcha')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Protect login and registration with Aliyun Captcha 2.0'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={(checked) =>
                      enableProvider('AliyunCaptchaCheckEnabled', checked)
                    }
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <SettingsControlGroup>
            <FormField
              control={form.control}
              name='AliyunCaptchaRegion'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Instance Region')}</FormLabel>
                  <FormControl>
                    <Select
                      items={[
                        { value: 'cn', label: t('Mainland China (cn)') },
                        { value: 'sgp', label: t('Singapore (sgp)') },
                      ]}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <SelectTrigger>
                        <SelectValue
                          placeholder={t('Select the instance region')}
                        />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          <SelectItem value='cn'>
                            {t('Mainland China (cn)')}
                          </SelectItem>
                          <SelectItem value='sgp'>
                            {t('Singapore (sgp)')}
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </FormControl>
                  <FormDescription>
                    {t(
                      'The region of the instance. The server calls the verification endpoint of this region.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='AliyunCaptchaPrefix'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Instance Prefix')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('Your Aliyun Captcha prefix')}
                      autoComplete='off'
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'The identity prefix of the Aliyun Captcha 2.0 instance, shown on the overview page of its console.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='AliyunCaptchaSceneId'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Scene ID')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('Your Aliyun Captcha scene ID')}
                      autoComplete='off'
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'The ID of a scene whose access type is Web/H5, created in the Aliyun Captcha console.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='AliyunCaptchaAccessKeyId'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('AccessKey ID')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('Your Aliyun AccessKey ID')}
                      autoComplete='off'
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Use the AccessKey of a RAM user that has the AliyunYundunAFSFullAccess policy, never the AccessKey of the root account.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='AliyunCaptchaAccessKeySecret'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('AccessKey Secret')}</FormLabel>
                  <FormControl>
                    <Input
                      type='password'
                      placeholder={t('Your Aliyun AccessKey Secret')}
                      autoComplete='new-password'
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Leave empty to keep the saved secret.')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsControlGroup>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
