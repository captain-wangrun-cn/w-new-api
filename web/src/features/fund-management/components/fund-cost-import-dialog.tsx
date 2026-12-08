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
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { ModelMappingEditor } from '@/features/channels/components/model-mapping-editor'
import { getUserModels } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'

import {
  deriveModelCosts,
  fetchFundUpstreamRatios,
  getFundConfig,
  previewModelCosts,
  updateFundConfig,
} from '../api'
import { ERROR_MESSAGES } from '../constants'
import { describeDeriveResult } from '../lib/derive-result'
import type {
  FundCustomUpstream,
  FundModelCost,
  FundUpstreamRatioData,
} from '../types'

type ModelMappings = Record<string, string>

function sameMappings(left: ModelMappings, right: ModelMappings) {
  const entries = Object.entries(left)
  return (
    entries.length === Object.keys(right).length &&
    entries.every(
      ([name, target]) => Object.hasOwn(right, name) && right[name] === target
    )
  )
}

function getUpstreamModelNames(upstreams: FundUpstreamRatioData[]) {
  const names = new Set<string>()
  for (const { data } of upstreams) {
    const modes = data.billing_mode as Record<string, unknown> | undefined
    for (const field of ['model_ratio', 'model_price', 'billing_expr']) {
      const prices = data[field]
      if (!prices || typeof prices !== 'object' || Array.isArray(prices)) {
        continue
      }
      for (const [name, price] of Object.entries(prices)) {
        const expression = modes?.[name] === 'tiered_expr'
        if (
          field === 'billing_expr'
            ? expression && typeof price === 'string' && price.trim()
            : !expression &&
              typeof price === 'number' &&
              Number.isFinite(price) &&
              price >= 0
        ) {
          names.add(name)
        }
      }
    }
  }
  return [...names].sort()
}

function costValue(cost: FundModelCost) {
  if (cost.price_type === 'call') return cost.call_cost
  if (cost.price_type === 'expression' || cost.price_type === 'ratio') {
    return cost.expr_unit_cost
  }
  return cost.input_cost
}

export function FundCostImportDialog(props: {
  open: boolean
  channels: { id: number; name: string; base_url: string }[]
  customUpstreams: FundCustomUpstream[]
  keepManual: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [raw, setRaw] = useState<FundUpstreamRatioData[]>([])
  const [savedMappings, setSavedMappings] = useState<ModelMappings>({})
  const [mappingInput, setMappingInput] = useState('')
  const [incomplete, setIncomplete] = useState(false)
  const [preview, setPreview] = useState<{
    mappings: ModelMappings
    costs: FundModelCost[]
  } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [mappingSaved, setMappingSaved] = useState(false)
  const [previewError, setPreviewError] = useState<{
    error: unknown
    mappings: ModelMappings
  } | null>(null)
  const localModels = useQuery({
    enabled: props.open,
    queryKey: ['user-models'],
    queryFn: getUserModels,
    staleTime: 5 * 60 * 1000,
  })
  const targetModels = useMemo(() => getUpstreamModelNames(raw), [raw])
  const mappings = useMemo(() => {
    if (incomplete) return null
    try {
      return JSON.parse(mappingInput || '{}') as ModelMappings
    } catch {
      return null
    }
  }, [mappingInput, incomplete])
  const previewCurrent =
    preview !== null &&
    mappings !== null &&
    sameMappings(preview.mappings, mappings)
  const candidates = preview?.costs ?? []
  const keyword = search.trim().toLowerCase()
  const visibleCosts = candidates.filter(({ model_name: name }) => {
    const currentPreview = preview
    if (!currentPreview) return false
    const target = currentPreview.mappings[name] ?? name
    return (
      name.toLowerCase().includes(keyword) ||
      target.toLowerCase().includes(keyword)
    )
  })

  const readMappings = async () => {
    const response = await getFundConfig()
    if (!response.success || !response.data) {
      throw createServerError(response, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
    }
    return response.data.upstream_model_mappings ?? {}
  }

  const previewCosts = useCallback(
    async (
      upstreams: FundUpstreamRatioData[],
      modelMappings: ModelMappings
    ) => {
      const response = await previewModelCosts({
        upstreams,
        model_mappings: modelMappings,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t(ERROR_MESSAGES.DERIVE_FAILED))
      }
      return { mappings: modelMappings, costs: response.data }
    },
    [t]
  )

  const applyPreview = useCallback((result: NonNullable<typeof preview>) => {
    setPreview(result)
    setSelected((previous) => {
      const available = new Set(result.costs.map((cost) => cost.model_name))
      if (previous.size === 0) return available
      const next = new Set([...previous].filter((name) => available.has(name)))
      for (const [localName, upstreamName] of Object.entries(result.mappings)) {
        if (previous.has(upstreamName) && available.has(localName)) {
          next.add(localName)
        }
      }
      return next
    })
  }, [])

  const fetchPrices = useMutation({
    mutationFn: async () => {
      const upstreams = [
        ...props.channels.map(({ id, name, base_url }) => ({
          id,
          name,
          base_url,
        })),
        ...props.customUpstreams.map(({ name, base_url, endpoint, key }) => ({
          name,
          base_url,
          endpoint,
          key,
        })),
      ]
      const [response, stored] = await Promise.all([
        fetchFundUpstreamRatios({ upstreams, timeout: 20 }),
        readMappings(),
      ])
      if (!response.success || !response.data) {
        throw createServerError(
          response,
          t(ERROR_MESSAGES.FETCH_UPSTREAM_FAILED)
        )
      }
      return {
        stored,
        results: response.data.test_results ?? [],
        raw: Object.entries(response.data.raw ?? {}).map(([name, data]) => ({
          name,
          data,
        })),
      }
    },
    onSuccess: async (result) => {
      setPreviewError(null)
      setRaw(result.raw)
      setSavedMappings(result.stored)
      setMappingInput(JSON.stringify(result.stored))
      if (getUpstreamModelNames(result.raw).length > 0) {
        try {
          const previewResult = await previewCosts(result.raw, result.stored)
          setPreview(previewResult)
          setSelected(
            new Set(previewResult.costs.map((cost) => cost.model_name))
          )
        } catch (error) {
          setPreviewError({ error, mappings: result.stored })
        }
      }
    },
    onError: (error) => handleServerError(error),
  })

  const refreshPreview = useMutation({
    mutationFn: (modelMappings: ModelMappings) =>
      previewCosts(raw, modelMappings),
    onSuccess: (result) => {
      setPreviewError(null)
      applyPreview(result)
    },
    onError: (error, modelMappings) => {
      setPreviewError({ error, mappings: modelMappings })
      handleServerError(error)
    },
  })

  useEffect(() => {
    if (!props.open || mappings === null || !raw.length) return
    const currentMappings = mappings
    const timer = window.setTimeout(async () => {
      try {
        const result = await previewCosts(raw, currentMappings)
        setPreviewError(null)
        applyPreview(result)
      } catch (error) {
        setPreviewError({ error, mappings: currentMappings })
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [
    props.open,
    mappingInput,
    incomplete,
    raw,
    previewCosts,
    applyPreview,
    mappings,
  ])

  const importCosts = useMutation({
    mutationFn: async (confirmed: NonNullable<typeof preview>) => {
      if (!mappings || !sameMappings(confirmed.mappings, mappings)) {
        throw new Error(t('Complete or remove unfinished mappings.'))
      }
      if (!previewCurrent) {
        throw new Error(t('Refresh the preview before importing.'))
      }
      const latest = await readMappings()
      if (!sameMappings(latest, confirmed.mappings)) {
        if (!sameMappings(latest, savedMappings)) {
          throw new Error(
            t(
              'Model mappings changed elsewhere. Reopen the import dialog and review the latest mappings.'
            )
          )
        }
        const saved = await updateFundConfig({
          upstream_model_mappings: confirmed.mappings,
        })
        if (!saved.success) {
          throw createServerError(saved, t(ERROR_MESSAGES.CONFIG_UPDATE_FAILED))
        }
        setSavedMappings(confirmed.mappings)
        setMappingSaved(true)
        void client.invalidateQueries({ queryKey: ['fund-config'] })
      }
      const result = await deriveModelCosts({
        upstreams: raw,
        model_mappings: confirmed.mappings,
        keep_manual: props.keepManual,
        models: [...selected],
      })
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.DERIVE_FAILED))
      }
      return result.data
    },
    onSuccess: (result) => {
      toast.success(describeDeriveResult(t, result.updated, result.kept_manual))
      void client.invalidateQueries({ queryKey: ['fund-model-costs'] })
      void client.invalidateQueries({ queryKey: ['fund-summary'] })
      props.onClose()
    },
    onError: (error) => handleServerError(error),
  })

  const busy =
    fetchPrices.isPending || refreshPreview.isPending || importCosts.isPending
  const hasPrices = targetModels.length > 0
  const selectedVisible = visibleCosts.filter((cost) =>
    selected.has(cost.model_name)
  ).length

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose()
      }}
      title={t('Review upstream cost import')}
      description={t(
        'Match local models to upstream prices, then review the costs to import. Selling prices and channel routing stay unchanged.'
      )}
      contentClassName='sm:max-w-5xl'
      contentHeight='min(68vh, 720px)'
      showCloseButton={!busy}
      footer={
        <>
          <span className='text-muted-foreground mr-auto text-sm'>
            {t('{{count}} selected models', {
              count: previewCurrent ? selected.size : 0,
            })}
          </span>
          <Button variant='outline' disabled={busy} onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={busy || !previewCurrent || selected.size === 0}
            onClick={() => {
              if (previewCurrent && preview) importCosts.mutate(preview)
            }}
          >
            {importCosts.isPending
              ? t('Importing...')
              : t('Import selected ({{count}})', {
                  count: selected.size,
                })}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        {!hasPrices && !fetchPrices.isPending && (
          <Button onClick={() => fetchPrices.mutate()}>
            <RefreshCw aria-hidden='true' />
            {t('Fetch prices for review')}
          </Button>
        )}
        {fetchPrices.error && (
          <ErrorState
            icon={AlertTriangle}
            title={t('Unable to fetch upstream prices')}
            description={getServerErrorMessage(
              fetchPrices.error,
              t(ERROR_MESSAGES.FETCH_UPSTREAM_FAILED)
            )}
            onRetry={() => fetchPrices.mutate()}
            className='min-h-0 py-4'
          />
        )}
        {fetchPrices.data && (
          <ul className='space-y-1 text-sm' aria-live='polite'>
            {fetchPrices.data.results.map((result) => (
              <li key={result.name} className='flex items-start gap-2'>
                {result.status === 'success' ? (
                  <CheckCircle2
                    className='mt-0.5 size-4 shrink-0 text-green-600'
                    aria-hidden='true'
                  />
                ) : (
                  <XCircle
                    className='text-destructive mt-0.5 size-4 shrink-0'
                    aria-hidden='true'
                  />
                )}
                <span className='break-all'>
                  <span className='font-medium'>{result.name}</span>
                  {' · '}
                  {result.status === 'success'
                    ? t('Connection successful')
                    : result.error || t('Connection failed')}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(fetchPrices.isPending || refreshPreview.isPending) && (
          <LoadingState />
        )}
        {fetchPrices.isSuccess && !hasPrices && (
          <p className='text-muted-foreground text-sm'>
            {t('No importable model costs found in upstream pricing.')}
          </p>
        )}
        {hasPrices && (
          <section
            className='border-primary/40 space-y-3 rounded-lg border border-l-2 p-3 sm:p-4'
            aria-labelledby='upstream-cost-mappings'
          >
            <h3 id='upstream-cost-mappings' className='text-sm font-semibold'>
              {t('Upstream model name mapping')}
            </h3>
            <ModelMappingEditor
              visualOnly
              sourceLabel='Local model name'
              targetLabel='Upstream Model Name'
              visualDescription={t(
                'Add a mapping when the names differ. Confirming saves these mappings for scheduled cost sync as well.'
              )}
              sourceModelOptions={localModels.data?.data}
              targetModelOptions={targetModels}
              value={mappingInput}
              onChange={(value, hasIncompleteRows) => {
                setPreviewError(null)
                setMappingInput(value)
                setIncomplete(Boolean(hasIncompleteRows))
              }}
              disabled={busy}
            />
            {!previewCurrent && (
              <div className='flex flex-wrap items-center gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={busy || mappings === null}
                  onClick={() => {
                    if (mappings) refreshPreview.mutate(mappings)
                  }}
                >
                  <RefreshCw aria-hidden='true' />
                  {t('Refresh preview')}
                </Button>
                <span className='text-muted-foreground text-xs' role='status'>
                  {incomplete
                    ? t('Complete or remove unfinished mappings.')
                    : t('Refresh the preview before importing.')}
                </span>
              </div>
            )}
          </section>
        )}
        {preview !== null && (
          <section
            className='space-y-2'
            aria-labelledby='upstream-cost-preview'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h3 id='upstream-cost-preview' className='text-sm font-semibold'>
                {t('Cost preview')}
              </h3>
              {candidates.length > 0 && (
                <Input
                  className='w-full sm:w-64'
                  aria-label={t('Search models')}
                  placeholder={t('Search models...')}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              )}
            </div>
            {previewError &&
              sameMappings(previewError.mappings, mappings ?? {}) && (
                <ErrorState
                  icon={AlertTriangle}
                  title={t('Unable to update cost preview')}
                  description={getServerErrorMessage(
                    previewError.error,
                    t(ERROR_MESSAGES.DERIVE_FAILED)
                  )}
                  onRetry={() => refreshPreview.mutate(previewError.mappings)}
                  className='min-h-0 py-4'
                />
              )}
            {refreshPreview.isPending && <LoadingState />}
            {!previewError && !previewCurrent && !refreshPreview.isPending && (
              <div
                className='text-muted-foreground flex items-center gap-2 py-4 text-sm'
                role='status'
              >
                <RefreshCw aria-hidden='true' className='size-4 animate-spin' />
                {t('Updating...')}
              </div>
            )}
            <div className='max-h-80 overflow-auto rounded-lg border'>
              <table className='w-full min-w-112 text-start text-xs'>
                <thead className='bg-background text-muted-foreground sticky top-0'>
                  <tr>
                    <th className='w-10 p-2 text-start'>
                      <Checkbox
                        aria-label={t('Select all model costs')}
                        disabled={
                          busy || !previewCurrent || visibleCosts.length === 0
                        }
                        checked={
                          visibleCosts.length > 0 &&
                          selectedVisible === visibleCosts.length
                        }
                        indeterminate={
                          selectedVisible > 0 &&
                          selectedVisible < visibleCosts.length
                        }
                        onCheckedChange={(checked) =>
                          setSelected((previous) => {
                            const next = new Set(previous)
                            for (const { model_name: name } of visibleCosts) {
                              if (checked) next.add(name)
                              else next.delete(name)
                            }
                            return next
                          })
                        }
                      />
                    </th>
                    <th className='p-2 text-start'>{t('Local model name')}</th>
                    <th className='p-2 text-start'>
                      {t('Upstream Model Name')}
                    </th>
                    <th className='p-2 text-start'>{t('Price type')}</th>
                    <th className='p-2 text-end'>{t('Unit cost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleCosts.map((item) => {
                    const name = item.model_name
                    const localName =
                      Object.entries(preview.mappings).find(
                        ([, upstreamName]) => upstreamName === name
                      )?.[0] ?? name
                    return (
                      <tr key={name} className='border-t'>
                        <td className='p-2'>
                          <Checkbox
                            aria-label={t('Select model cost: {{name}}', {
                              name: localName,
                            })}
                            checked={selected.has(name)}
                            disabled={busy || !previewCurrent}
                            onCheckedChange={(checked) =>
                              setSelected((previous) => {
                                const next = new Set(previous)
                                if (checked) next.add(name)
                                else next.delete(name)
                                return next
                              })
                            }
                          />
                        </td>
                        <td className='p-2 font-mono font-medium break-all'>
                          {localName}
                        </td>
                        <td className='text-muted-foreground p-2 font-mono break-all'>
                          {name}
                        </td>
                        <td className='p-2'>
                          {t(
                            (
                              {
                                call: 'Per call',
                                expression: 'Expression',
                                ratio: 'Ratio',
                                token: 'Per token',
                              } as Record<string, string>
                            )[item.price_type] ?? item.price_type
                          )}
                        </td>
                        <td className='p-2 text-end font-mono tabular-nums'>
                          {costValue(item)}
                        </td>
                      </tr>
                    )
                  })}
                  {visibleCosts.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className='text-muted-foreground p-4 text-center'
                      >
                        {candidates.length
                          ? t('No matching items')
                          : t(
                              'No importable model costs found in upstream pricing.'
                            )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {mappingSaved && importCosts.isError && (
          <p role='alert' className='text-destructive text-sm'>
            {t(
              'Model mappings were saved, but the costs were not imported. You can retry the import.'
            )}
          </p>
        )}
      </div>
    </Dialog>
  )
}
