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
import { api } from '@/lib/api'

import type {
  ApiResponse,
  DeriveFundModelCostsResult,
  FundConfig,
  FundEntryPayload,
  FundModelCost,
  FundModelCostPayload,
  FundSummary,
  FundUpstreamRatioData,
  GetFundEntriesParams,
  GetFundEntriesResponse,
} from './types'

// ============================================================================
// Fund Management (operator ledger)
// ============================================================================

export async function getFundSummary(): Promise<ApiResponse<FundSummary>> {
  const res = await api.get('/api/fund/summary')
  return res.data
}

export interface FundProfitRange {
  start: number
  end: number
  income: number
  extra_income: number
  cost_total: number
  realized_profit: number
  available_profit: number
}

// getFundProfit 按秒级时间戳获取窗口利润；省略参数时后端默认当日。
export async function getFundProfit(params: {
  start?: number
  end?: number
}): Promise<ApiResponse<FundProfitRange>> {
  const search = new URLSearchParams()
  if (params.start) search.set('start', String(params.start))
  if (params.end) search.set('end', String(params.end))
  const suffix = search.toString() ? `?${search.toString()}` : ''
  const res = await api.get(`/api/fund/profit${suffix}`)
  return res.data
}

export async function getFundConfig(): Promise<ApiResponse<FundConfig>> {
  const res = await api.get('/api/fund/config')
  return res.data
}

export async function updateFundConfig(
  data: Partial<
    Pick<
      FundConfig,
      | 'cost_sync'
      | 'cost_mode'
      | 'cost_unit_price'
      | 'cost_ratio'
      | 'custom_upstreams'
      | 'upstream_conversions'
    >
  > & {
    channel_credentials?: Record<number, string>
    upstream_model_mappings?: Record<string, string>
  }
): Promise<ApiResponse> {
  const res = await api.put('/api/fund/config', data)
  return res.data
}

export async function getFundEntries(
  params: GetFundEntriesParams = {}
): Promise<GetFundEntriesResponse> {
  const { p = 1, page_size = 10, entry_type = '' } = params
  const queryParams = new URLSearchParams()
  queryParams.set('p', String(p))
  queryParams.set('page_size', String(page_size))
  if (entry_type) queryParams.set('entry_type', entry_type)
  const res = await api.get(`/api/fund/entries?${queryParams.toString()}`)
  return res.data
}

export async function createFundEntry(
  data: FundEntryPayload
): Promise<ApiResponse<FundEntryPayload & { id: number }>> {
  const res = await api.post('/api/fund/entries', data)
  return res.data
}

export async function updateFundEntry(
  id: number,
  data: FundEntryPayload
): Promise<ApiResponse> {
  const res = await api.patch(`/api/fund/entries/${id}`, data)
  return res.data
}

export async function deleteFundEntry(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/fund/entries/${id}`)
  return res.data
}

// ============================================================================
// Per-model cost prices
// ============================================================================

export async function getModelCosts(): Promise<ApiResponse<FundModelCost[]>> {
  const res = await api.get('/api/fund/model-costs')
  return res.data
}

export async function createModelCost(
  data: FundModelCostPayload
): Promise<ApiResponse<FundModelCost>> {
  const res = await api.post('/api/fund/model-costs', data)
  return res.data
}

export async function updateModelCost(
  id: number,
  data: FundModelCostPayload
): Promise<ApiResponse> {
  const res = await api.put(`/api/fund/model-costs/${id}`, data)
  return res.data
}

export async function deleteModelCost(id: number): Promise<ApiResponse> {
  const res = await api.delete(`/api/fund/model-costs/${id}`)
  return res.data
}

export async function deleteModelCosts(
  ids: number[]
): Promise<ApiResponse<{ deleted: number }>> {
  const res = await api.post('/api/fund/model-costs/batch-delete', { ids })
  return res.data
}

export interface FetchFundUpstreamRatiosResult {
  success: boolean
  message?: string
  data?: {
    test_results: { name: string; status: string; error?: string }[]
    raw?: Record<string, Record<string, unknown>>
  }
}

export async function fetchFundUpstreamRatios(upstreams: {
  upstreams: {
    id?: number
    name: string
    base_url: string
    endpoint?: string
    key?: string
  }[]
  timeout: number
}): Promise<FetchFundUpstreamRatiosResult> {
  const res = await api.post('/api/ratio_sync/fetch', upstreams)
  return res.data
}

export async function previewModelCosts(data: {
  upstreams: FundUpstreamRatioData[]
  model_mappings?: Record<string, string>
}): Promise<ApiResponse<FundModelCost[]>> {
  const res = await api.post('/api/fund/model-costs/preview-upstream', data)
  return res.data
}

export async function deriveModelCosts(data: {
  upstreams: FundUpstreamRatioData[]
  keep_manual: boolean
  models?: string[]
  model_mappings?: Record<string, string>
}): Promise<ApiResponse<DeriveFundModelCostsResult>> {
  const res = await api.post('/api/fund/model-costs/derive-upstream', data)
  return res.data
}
