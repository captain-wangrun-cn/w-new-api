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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { fetchFundUpstreamRatios, updateFundConfig } from '../api'
import { ERROR_MESSAGES } from '../constants'
import type { FundConfig } from '../types'
import { FundCostImportDialog } from './fund-cost-import-dialog'
import { FundUpstreamConversionDialog } from './fund-upstream-conversion-dialog'

export function FundCostSyncSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [intervalDraft, setIntervalMinutes] = useState<string | null>(null)
  const [autoSyncDraft, setAutoSync] = useState<boolean | null>(null)
  const [conversionName, setConversionName] = useState<string | null>(null)
  const [channelDraft, setSelectedChannels] = useState<number[] | null>(null)
  const [keepManual, setKeepManual] = useState(true)
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('')
  const [customEndpoint, setCustomEndpoint] = useState('')
  const [customKey, setCustomKey] = useState('')
  const [channelKeysDraft, setChannelKeysDraft] = useState<
    Record<number, string>
  >({})
  const [channelKeySaving, setChannelKeySaving] = useState<number | null>(null)
  const [connectionTest, setConnectionTest] = useState<
    { name: string; status: string; error?: string }[] | null
  >(null)

  const configQuery = useQuery({
    queryKey: ['fund-config'],
    queryFn: async () => {
      const res = await api.get('/api/fund/config')
      const result = res.data as {
        success: boolean
        data?: FundConfig
      }
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })

  const channelsQuery = useQuery({
    queryKey: ['fund-syncable-channels'],
    queryFn: async () => {
      const res = await api.get('/api/ratio_sync/channels')
      const result = res.data as {
        success: boolean
        data?: { id: number; name: string; base_url: string }[]
      }
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.FETCH_UPSTREAM_FAILED))
      }
      return result.data
    },
  })

  const syncConfig = configQuery.data?.cost_sync
  const intervalMinutes =
    intervalDraft ?? String(syncConfig?.interval_minutes ?? 60)
  const autoSync = autoSyncDraft ?? syncConfig?.enabled ?? false
  const selectedChannels = channelDraft ?? syncConfig?.channel_ids ?? []
  const saveSync = useMutation({
    mutationFn: async () => {
      const result = await updateFundConfig({
        cost_sync: {
          enabled: autoSync,
          interval_minutes: Number(intervalMinutes),
          channel_ids: selectedChannels,
        },
      })
      if (!result.success) {
        throw createServerError(
          result,
          t('Invalid cost synchronization configuration')
        )
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['fund-config'] })
      toast.success(t('Cost synchronization settings saved'))
    },
    onError: handleServerError,
  })
  const customUpstreams = configQuery.data?.custom_upstreams ?? []
  const channelCredentials = configQuery.data?.channel_credentials ?? {}

  const saveChannelCredential = async (channelId: number) => {
    const value = channelKeysDraft[channelId]?.trim() ?? ''
    if (!value) return
    setChannelKeySaving(channelId)
    try {
      const result = await updateFundConfig({
        channel_credentials: { [channelId]: value },
      })
      if (!result.success) {
        handleServerError(result, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
        return
      }
      setChannelKeysDraft((draft) => ({ ...draft, [channelId]: '' }))
      await queryClient.invalidateQueries({ queryKey: ['fund-config'] })
      toast.success(t('Access token saved'))
    } catch (error) {
      handleServerError(error)
    } finally {
      setChannelKeySaving(null)
    }
  }

  const clearChannelCredential = async (channelId: number) => {
    setChannelKeySaving(channelId)
    try {
      const result = await updateFundConfig({
        channel_credentials: { [channelId]: '' },
      })
      if (!result.success) {
        handleServerError(result, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
        return
      }
      await queryClient.invalidateQueries({ queryKey: ['fund-config'] })
      toast.success(t('Access token removed'))
    } catch (error) {
      handleServerError(error)
    } finally {
      setChannelKeySaving(null)
    }
  }

  const saveConfig = async (
    upstreams: NonNullable<FundConfig['custom_upstreams']>
  ) => {
    const result = await updateFundConfig({ custom_upstreams: upstreams })
    if (!result.success) {
      handleServerError(result, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
      return false
    }
    queryClient.invalidateQueries({ queryKey: ['fund-config'] })
    return true
  }

  const addCustomMutation = useMutation({
    mutationFn: async () => {
      const ok = await saveConfig([
        ...customUpstreams,
        {
          name: customName.trim(),
          base_url: customUrl.trim(),
          endpoint: customEndpoint.trim(),
          key: customKey.trim() || undefined,
        },
      ])
      return ok
    },
    onSuccess: (ok) => {
      if (ok) {
        setCustomName('')
        setCustomUrl('')
        setCustomEndpoint('')
        setCustomKey('')
      }
    },
  })

  const removeCustomMutation = useMutation({
    mutationFn: async (index: number) => {
      const next = customUpstreams.filter((_, position) => position !== index)
      return saveConfig(next)
    },
  })

  const testConnectionMutation = useMutation({
    mutationFn: async () => {
      const upstreams = [
        ...(channelsQuery.data ?? [])
          .filter((channel) => selectedChannels.includes(channel.id))
          .map((channel) => ({
            id: channel.id,
            name: channel.name,
            base_url: channel.base_url,
          })),
        ...customUpstreams.map((item) => ({
          name: item.name,
          base_url: item.base_url,
          endpoint: item.endpoint,
          key: item.key,
        })),
      ]
      if (upstreams.length === 0) {
        throw new Error(t(ERROR_MESSAGES.FETCH_UPSTREAM_FAILED))
      }
      const result = await fetchFundUpstreamRatios({ upstreams, timeout: 20 })
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.FETCH_UPSTREAM_FAILED))
      }
      return result.data.test_results ?? []
    },
    onSuccess: (results) => setConnectionTest(results),
    onMutate: () => setConnectionTest(null),
    onError: (error) => {
      setConnectionTest(null)
      handleServerError(error)
    },
  })

  const [importOpen, setImportOpen] = useState(false)

  const toggleChannel = (id: number) => {
    setSelectedChannels((draft) => {
      const current = draft ?? syncConfig?.channel_ids ?? []
      return current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    })
  }

  return (
    <div className='flex flex-col gap-2 rounded-lg border p-3'>
      <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
        <Label className='text-sm font-medium'>
          {t('Fetch from upstream channels')}
        </Label>
        {channelsQuery.isLoading ? (
          <LoadingState message={t('Loading channels...')} />
        ) : (
          <div className='flex flex-wrap items-center gap-3'>
            {(channelsQuery.data ?? [])
              .filter((channel) => channel.id > 0)
              .map((channel) => (
                <div
                  key={channel.id}
                  className='flex flex-wrap items-center gap-1.5 text-sm'
                >
                  <Checkbox
                    checked={selectedChannels.includes(channel.id)}
                    onCheckedChange={() => toggleChannel(channel.id)}
                    aria-label={channel.name}
                  />
                  {channel.name}
                  <span className='text-muted-foreground text-xs'>
                    {channel.base_url} /api/pricing
                  </span>
                  <div className='flex items-center gap-1'>
                    <Input
                      className='h-8 w-56'
                      type='password'
                      autoComplete='new-password'
                      placeholder={
                        channelCredentials[channel.id]
                          ? t(
                              'Dashboard PAT saved; enter a new token to replace'
                            )
                          : t('Dashboard PAT (nap_), if required')
                      }
                      aria-label={t('Dashboard PAT for {{name}}', {
                        name: channel.name,
                      })}
                      value={channelKeysDraft[channel.id] ?? ''}
                      onChange={(event) =>
                        setChannelKeysDraft((draft) => ({
                          ...draft,
                          [channel.id]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={
                        channelKeySaving === channel.id ||
                        !(channelKeysDraft[channel.id] ?? '').trim()
                      }
                      onClick={() => void saveChannelCredential(channel.id)}
                    >
                      {t('Save token')}
                    </Button>
                    {channelCredentials[channel.id] && (
                      <Button
                        size='sm'
                        variant='ghost'
                        disabled={channelKeySaving === channel.id}
                        onClick={() => void clearChannelCredential(channel.id)}
                      >
                        {t('Clear token')}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        )}
      </div>

      <div className='flex flex-col gap-2 text-sm'>
        <Label className='text-sm font-medium'>{t('Custom upstreams')}</Label>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Reads pricing from the configured upstream URL. The default path is /api/pricing; this app calls /api/ratio_sync/fetch as a proxy.'
          )}
        </p>
        <p className='text-muted-foreground text-xs'>
          {t(
            'If the upstream /api/pricing requires login, the key must be a dashboard access token (nap_) issued by that upstream, not a provider relay key.'
          )}
        </p>
        {customUpstreams.length > 0 && (
          <div className='flex flex-col gap-1.5'>
            {customUpstreams.map((item, index) => (
              <div
                key={`${item.name}-${item.base_url}`}
                className='text-muted-foreground flex items-center gap-2'
              >
                <span className='text-foreground font-medium'>{item.name}</span>
                <span className='truncate'>{item.base_url}</span>
                <span className='text-xs'>
                  {item.endpoint || '/api/pricing'}
                </span>
                <Button
                  variant='ghost'
                  size='icon'
                  className='h-7 w-7'
                  aria-label={t('Delete custom upstream')}
                  onClick={() => removeCustomMutation.mutate(index)}
                >
                  <Trash2 className='text-destructive h-3.5 w-3.5' />
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className='flex flex-wrap items-center gap-2'>
          <Input
            className='h-8 w-36'
            placeholder={t('Name')}
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
          />
          <Input
            className='h-8 w-64'
            placeholder={t('Base URL, e.g. https://upstream.example.com')}
            value={customUrl}
            onChange={(event) => setCustomUrl(event.target.value)}
          />
          <Input
            className='h-8 w-40'
            placeholder={t('Endpoint, default /api/pricing')}
            value={customEndpoint}
            onChange={(event) => setCustomEndpoint(event.target.value)}
          />
          <Input
            className='h-8 w-48'
            type='password'
            placeholder={t(
              'Access token (nap_) if the pricing endpoint requires auth'
            )}
            value={customKey}
            onChange={(event) => setCustomKey(event.target.value)}
          />
          <Button
            size='sm'
            variant='outline'
            disabled={
              addCustomMutation.isPending ||
              customName.trim() === '' ||
              customUrl.trim() === ''
            }
            onClick={() => addCustomMutation.mutate()}
          >
            <Plus className='h-4 w-4' />
            {t('Add')}
          </Button>
        </div>
      </div>

      {(selectedChannels.length > 0 || customUpstreams.length > 0) && (
        <div className='flex flex-col gap-2 rounded-lg border p-3'>
          <Label>{t('Upstream currency conversion')}</Label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Each upstream can use its own conversion. Without an override, the global purchase cost is used; a zero conversion blocks synchronization.'
            )}
          </p>
          <div className='flex flex-wrap gap-2'>
            {[
              ...(channelsQuery.data ?? [])
                .filter((item) => selectedChannels.includes(item.id))
                .map((item) => `${item.name}(${item.id})`),
              ...customUpstreams.map((item) => item.name),
            ].map((name) => (
              <Button
                key={name}
                size='sm'
                variant='outline'
                aria-label={t('Conversion: {{name}}', { name })}
                onClick={() => setConversionName(name)}
              >
                {name} ·{' '}
                {configQuery.data?.upstream_conversions?.[name]
                  ? t('Custom conversion')
                  : t('Default conversion')}
              </Button>
            ))}
          </div>
        </div>
      )}
      {conversionName && configQuery.data && (
        <FundUpstreamConversionDialog
          name={conversionName}
          config={configQuery.data}
          onClose={() => setConversionName(null)}
        />
      )}
      <div className='flex flex-wrap items-center gap-4'>
        <label className='flex items-center gap-2 text-sm'>
          <Switch checked={keepManual} onCheckedChange={setKeepManual} />
          {t('Keep manually set costs')}
        </label>
        <Button
          size='sm'
          variant='outline'
          disabled={
            testConnectionMutation.isPending ||
            (selectedChannels.length === 0 && customUpstreams.length === 0)
          }
          onClick={() => testConnectionMutation.mutate()}
        >
          {testConnectionMutation.isPending
            ? t('Testing connection...')
            : t('Test connection')}
        </Button>
        <Button
          size='sm'
          disabled={
            selectedChannels.length === 0 && customUpstreams.length === 0
          }
          onClick={() => setImportOpen(true)}
        >
          <RefreshCw className='h-4 w-4' />
          {t('Update costs from upstream')}
        </Button>
      </div>
      {importOpen && (
        <FundCostImportDialog
          open={importOpen}
          channels={(channelsQuery.data ?? []).filter((channel) =>
            selectedChannels.includes(channel.id)
          )}
          customUpstreams={customUpstreams}
          keepManual={keepManual}
          onClose={() => setImportOpen(false)}
        />
      )}
      <section
        className='space-y-3 rounded-lg border p-3'
        aria-label={t('Scheduled cost synchronization')}
      >
        <label className='flex items-center gap-2'>
          <Switch
            aria-label={t('Scheduled cost synchronization')}
            checked={autoSync}
            onCheckedChange={setAutoSync}
          />
          {t('Scheduled cost synchronization')}
        </label>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Only updates upstream costs, preserves manual costs, and never changes selling prices. Failed sources leave saved costs unchanged. Results are recorded in system tasks.'
          )}
        </p>
        <div className='flex flex-wrap items-end gap-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='cost-sync-minutes'>
              {t('Sync interval (minutes)')}
            </Label>
            <Input
              id='cost-sync-minutes'
              type='number'
              min='5'
              max='10080'
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(e.target.value)}
            />
          </div>
          <Button
            variant='outline'
            disabled={
              saveSync.isPending ||
              !Number.isInteger(Number(intervalMinutes)) ||
              Number(intervalMinutes) < 5 ||
              Number(intervalMinutes) > 10080 ||
              (autoSync &&
                selectedChannels.length === 0 &&
                customUpstreams.length === 0)
            }
            onClick={() => saveSync.mutate()}
          >
            {t('Save synchronization settings')}
          </Button>
        </div>
      </section>
      {connectionTest && (
        <ul className='flex flex-col gap-1 text-sm' aria-live='polite'>
          {connectionTest.map((result) => {
            const succeeded = result.status === 'success'
            return (
              <li key={result.name} className='flex items-start gap-2'>
                {succeeded ? (
                  <CheckCircle2
                    className='mt-0.5 h-4 w-4 text-green-600'
                    aria-hidden='true'
                  />
                ) : (
                  <XCircle
                    className='text-destructive mt-0.5 h-4 w-4'
                    aria-hidden='true'
                  />
                )}
                <span>
                  <span className='font-medium'>{result.name}</span>{' '}
                  {succeeded
                    ? t('Connection successful')
                    : result.error || t('Connection failed')}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
