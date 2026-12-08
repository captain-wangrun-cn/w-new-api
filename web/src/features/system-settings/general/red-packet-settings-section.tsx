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
import { useMutation } from '@tanstack/react-query'
import { Loader2, Send, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useForm, useWatch, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { PasswordInput } from '@/components/password-input'
import { Badge } from '@/components/ui/badge'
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
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { testRedPacketWebhook } from '@/features/red-packets/api'
import { RedPacketManagementDialog } from '@/features/red-packets/components/manage-dialog'
import { getCurrencyLabel } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

const ONEBOT_TEMPLATE_EXAMPLE = `{
  "group_id": 123456789,
  "message": "🧧 {{sender_name}} 发了一个 {{formatted_amount}} 的{{type_label}}（共 {{count}} 份）！\\n祝福语：{{greeting}}\\n领取链接：{{link}}"
}`

const schema = z
  .object({
    enabled: z.boolean(),
    minAmount: z.coerce.number().min(1).max(1e9),
    maxAmount: z.coerce.number().min(1).max(1e9),
    dailyLimit: z.coerce.number().int().min(1).max(1000),
    maxCount: z.coerce.number().int().min(1).max(1000),
    webhookEnabled: z.boolean(),
    webhookUrl: z.string().max(2048),
    webhookMethod: z.enum(['POST', 'GET']),
    webhookToken: z.string().max(1024),
    clearWebhookToken: z.boolean(),
    webhookBodyTemplate: z.string().max(8192),
  })
  .superRefine((values, ctx) => {
    if (values.maxAmount < values.minAmount) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxAmount'],
        message: 'Maximum amount cannot be less than minimum amount',
      })
    }
  })

type Values = z.infer<typeof schema>

interface RedPacketSettingsSectionProps {
  defaultValues: {
    enabled: boolean
    minAmount: number
    maxAmount: number
    dailyLimit: number
    maxCount: number
    webhookEnabled: boolean
    webhookUrl: string
    webhookMethod: string
    webhookTokenConfigured: boolean
    webhookBodyTemplate: string
  }
}

export function RedPacketSettingsSection(
  props: RedPacketSettingsSectionProps
) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const currencyLabel = getCurrencyLabel()
  const [manageOpen, setManageOpen] = useState(false)

  const normalizedMethod =
    props.defaultValues.webhookMethod?.toUpperCase() === 'GET' ? 'GET' : 'POST'

  const form = useForm<Values>({
    resolver: zodResolver(schema) as unknown as Resolver<Values>,
    defaultValues: {
      enabled: props.defaultValues.enabled,
      minAmount: props.defaultValues.minAmount,
      maxAmount: props.defaultValues.maxAmount,
      dailyLimit: props.defaultValues.dailyLimit,
      maxCount: props.defaultValues.maxCount,
      webhookEnabled: props.defaultValues.webhookEnabled,
      webhookUrl: props.defaultValues.webhookUrl,
      webhookMethod: normalizedMethod,
      webhookToken: '',
      clearWebhookToken: false,
      webhookBodyTemplate: props.defaultValues.webhookBodyTemplate,
    },
  })

  const { isDirty, isSubmitting } = form.formState
  const webhookEnabled = useWatch({
    control: form.control,
    name: 'webhookEnabled',
  })
  const webhookMethod = useWatch({
    control: form.control,
    name: 'webhookMethod',
  })
  const webhookUrl = useWatch({
    control: form.control,
    name: 'webhookUrl',
  })

  const testMutation = useMutation({
    mutationFn: () => testRedPacketWebhook(),
    onSuccess: (res) => {
      toast.success(t(res.message || 'Test notification sent successfully'))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to send test notification'))
    },
  })

  async function onSubmit(values: Values) {
    const updates: Array<{ key: string; value: string }> = []

    if (values.enabled !== props.defaultValues.enabled) {
      updates.push({
        key: 'red_packet_setting.enabled',
        value: String(values.enabled),
      })
    }
    if (values.minAmount !== props.defaultValues.minAmount) {
      updates.push({
        key: 'red_packet_setting.min_amount',
        value: String(values.minAmount),
      })
    }
    if (values.maxAmount !== props.defaultValues.maxAmount) {
      updates.push({
        key: 'red_packet_setting.max_amount',
        value: String(values.maxAmount),
      })
    }
    if (values.dailyLimit !== props.defaultValues.dailyLimit) {
      updates.push({
        key: 'red_packet_setting.daily_limit',
        value: String(values.dailyLimit),
      })
    }
    if (values.maxCount !== props.defaultValues.maxCount) {
      updates.push({
        key: 'red_packet_setting.max_count',
        value: String(values.maxCount),
      })
    }
    if (values.webhookEnabled !== props.defaultValues.webhookEnabled) {
      updates.push({
        key: 'red_packet_setting.webhook_enabled',
        value: String(values.webhookEnabled),
      })
    }
    const trimmedUrl = values.webhookUrl.trim()
    if (trimmedUrl !== props.defaultValues.webhookUrl.trim()) {
      updates.push({
        key: 'red_packet_setting.webhook_url',
        value: trimmedUrl,
      })
    }
    if (values.webhookMethod !== normalizedMethod) {
      updates.push({
        key: 'red_packet_setting.webhook_method',
        value: values.webhookMethod,
      })
    }
    const trimmedToken = values.webhookToken.trim()
    if (values.clearWebhookToken) {
      updates.push({
        key: 'red_packet_setting.webhook_token',
        value: '',
      })
    } else if (trimmedToken !== '') {
      updates.push({
        key: 'red_packet_setting.webhook_token',
        value: trimmedToken,
      })
    }
    if (
      values.webhookBodyTemplate.trim() !==
      props.defaultValues.webhookBodyTemplate.trim()
    ) {
      updates.push({
        key: 'red_packet_setting.webhook_body_template',
        value: values.webhookBodyTemplate.trim(),
      })
    }

    if (updates.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    for (const update of updates) {
      await updateOption.mutateAsync(update)
    }

    form.reset({
      ...values,
      webhookUrl: trimmedUrl,
      webhookToken: '',
      clearWebhookToken: false,
      webhookBodyTemplate: values.webhookBodyTemplate.trim(),
    })
  }

  return (
    <>
      <SettingsSection title={t('Balance Red Packet')}>
        <Form {...form}>
          <SettingsForm
            onSubmit={form.handleSubmit(onSubmit)}
            autoComplete='off'
          >
            <SettingsPageFormActions
              onSave={form.handleSubmit(onSubmit)}
              isSaving={updateOption.isPending || isSubmitting}
              isSaveDisabled={!isDirty}
              saveLabel='Save red packet settings'
            />

            <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3'>
              <div className='space-y-0.5'>
                <p className='text-sm font-medium'>
                  {t('Red Packet Management')}
                </p>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Inspect issued red packets, cancel and refund remaining balances, or release daily limits.'
                  )}
                </p>
              </div>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => setManageOpen(true)}
              >
                <Settings2 className='size-4' />
                {t('Manage Red Packets')}
              </Button>
            </div>

          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable balance red packet')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Allow users to send site-wide balance red packets from their wallet.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={updateOption.isPending || isSubmitting}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />

          <div className='grid gap-6 sm:grid-cols-2'>
            <FormField
              control={form.control}
              name='minAmount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Minimum amount')} ({currencyLabel})
                  </FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      step='any'
                      disabled={updateOption.isPending || isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Minimum balance required per red packet (default 600)')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='maxAmount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Maximum amount')} ({currencyLabel})
                  </FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      step='any'
                      disabled={updateOption.isPending || isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Maximum balance allowed per red packet (default 6000)')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='dailyLimit'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Site-wide daily limit')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      max={1000}
                      step={1}
                      disabled={updateOption.isPending || isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Maximum red packets allowed across the site per day')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='maxCount'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Maximum shares')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      max={1000}
                      step={1}
                      disabled={updateOption.isPending || isSubmitting}
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Maximum shares per red packet')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name='webhookEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('HTTP notification webhook')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Send an HTTP request immediately after a user issues a red packet (e.g. to a QQ bot).'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={updateOption.isPending || isSubmitting}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />

          {webhookEnabled && (
            <div className='space-y-4 rounded-xl border p-4'>
              <div className='grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]'>
                <FormField
                  control={form.control}
                  name='webhookUrl'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Webhook URL')}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder='http://127.0.0.1:3000/send_group_msg'
                          disabled={updateOption.isPending || isSubmitting}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Supports local/LAN/public HTTP(S) endpoints such as OneBot v11, NapCat, Lagrange, or custom webhooks.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='webhookMethod'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('HTTP Method')}</FormLabel>
                      <Select
                        items={[
                          { value: 'POST', label: 'POST' },
                          { value: 'GET', label: 'GET' },
                        ]}
                        value={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            <SelectItem value='POST'>POST</SelectItem>
                            <SelectItem value='GET'>GET</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name='webhookToken'
                render={({ field }) => (
                  <FormItem>
                    <div className='flex items-center gap-2'>
                      <FormLabel>{t('Bearer Token / Access Token')}</FormLabel>
                      {props.defaultValues.webhookTokenConfigured && (
                        <Badge variant='secondary'>{t('Configured')}</Badge>
                      )}
                    </div>
                    <FormControl>
                      <PasswordInput
                        placeholder={
                          props.defaultValues.webhookTokenConfigured
                            ? t('Leave blank to keep existing token')
                            : t('Optional Authorization Bearer token')
                        }
                        disabled={updateOption.isPending || isSubmitting}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Sent in the Authorization: Bearer <token> header and used for X-Webhook-Signature.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {props.defaultValues.webhookTokenConfigured && (
                <FormField
                  control={form.control}
                  name='clearWebhookToken'
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>{t('Clear saved token')}</FormLabel>
                        <FormDescription>
                          {t('Remove the currently stored webhook token.')}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                          disabled={updateOption.isPending || isSubmitting}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />
              )}

              {webhookMethod === 'POST' && (
                <FormField
                  control={form.control}
                  name='webhookBodyTemplate'
                  render={({ field }) => (
                    <FormItem>
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <FormLabel>{t('Custom JSON Payload Template')}</FormLabel>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          disabled={updateOption.isPending || isSubmitting}
                          onClick={() =>
                            form.setValue(
                              'webhookBodyTemplate',
                              ONEBOT_TEMPLATE_EXAMPLE,
                              { shouldDirty: true }
                            )
                          }
                        >
                          {t('Fill OneBot v11 Group Message Example')}
                        </Button>
                      </div>
                      <FormControl>
                        <Textarea
                          rows={5}
                          className='font-mono text-xs'
                          placeholder={t(
                            'Leave empty to send the default structured JSON payload.'
                          )}
                          disabled={updateOption.isPending || isSubmitting}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Optional. Available placeholders: {{sender_name}}, {{sender_username}}, {{amount}}, {{formatted_amount}}, {{count}}, {{type_label}}, {{greeting}}, {{code}}, {{link}}, {{message}}, {{total_quota}}.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
                <p className='text-muted-foreground text-xs'>
                  {isDirty
                    ? t('Save settings before sending a test notification.')
                    : t('Dispatch a test notification using saved settings.')}
                </p>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={
                    isDirty ||
                    !webhookUrl.trim() ||
                    testMutation.isPending ||
                    updateOption.isPending
                  }
                  onClick={() => testMutation.mutate()}
                >
                  {testMutation.isPending ? (
                    <Loader2 className='size-4 animate-spin' />
                  ) : (
                    <Send className='size-4' />
                  )}
                  {t('Send Test Request')}
                </Button>
              </div>
            </div>
          )}
        </SettingsForm>
      </Form>
    </SettingsSection>

      <RedPacketManagementDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
      />
    </>
  )
}
