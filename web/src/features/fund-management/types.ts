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
import { z } from 'zod'

// ============================================================================
// Fund Management Schema & Types
// ============================================================================

export const fundEntrySchema = z.object({
  id: z.number(),
  entry_type: z.string(),
  amount: z.number(),
  note: z.string(),
  create_time: z.number(),
  operator_id: z.number(),
})

export type FundEntry = z.infer<typeof fundEntrySchema>

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface GetFundEntriesParams {
  p?: number
  page_size?: number
  entry_type?: string
}

export interface GetFundEntriesResponse {
  success: boolean
  message?: string
  data?: {
    items: FundEntry[]
    total: number
    page: number
    page_size: number
  }
}

export interface FundEntryPayload {
  entry_type: string
  amount: number
  note: string
  create_time: number
}

export interface FundIncomeRow {
  provider: string
  money: number
  count: number
}

export interface FundMonthlyRow {
  month: string
  income: number
  consumed_usd: number
  cost: number
  profit: number
}

export interface FundModelCost {
  billing_expr?: string
  expr_unit_cost?: number
  multiplier?: number | null
  usage_schema?: string
  id: number
  model_name: string
  price_type: string
  input_cost: number
  output_cost: number
  cache_read_cost: number
  cache_write_cost: number
  call_cost: number
  cost_per_usd: number
  source: string
  update_time: number
}

export interface FundModelCostPayload {
  billing_expr?: string
  expr_unit_cost?: number
  multiplier?: number | null
  usage_schema?: string
  model_name: string
  price_type: string
  input_cost: number
  output_cost: number
  cache_read_cost: number
  cache_write_cost: number
  call_cost: number
}

export interface FundModelCostRow {
  unpriced_calls?: number
  model_name: string
  price_type: string
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  call_count: number
  input_cost: number
  output_cost: number
  cache_read_cost: number
  cache_write_cost: number
  call_cost: number
  consumed_usd: number
  cost_per_usd: number
  cost: number
}

export interface FundCustomUpstream {
  name: string
  base_url: string
  endpoint: string
  key?: string
  // GET /api/fund/config 只返回 key_configured，不回传明文 key；
  // 更新时省略 key 即保留已存凭证，clear_key 为 true 时删除。
  key_configured?: boolean
  clear_key?: boolean
}

export interface FundUpstreamConversion {
  target_currency: 'cny' | 'site_currency'
  rate: number
  source_units_per_credit: number
}

export interface FundConfig {
  cost_sync?: {
    enabled: boolean
    interval_minutes: number
    channel_ids: number[]
  }
  upstream_conversions?: Record<string, FundUpstreamConversion>
  site_currency_symbol?: string
  site_units_per_credit?: number
  cost_mode: string
  cost_unit_price: number
  cost_ratio: number
  sale_unit_price: number
  custom_upstreams?: FundCustomUpstream[]
  // Per-selected-channel PAT presence; secrets themselves are never returned.
  channel_credentials?: Record<number, boolean>
  // Local billing model name -> upstream pricing model name.
  upstream_model_mappings?: Record<string, string>
}

export interface FundSummary {
  income: {
    total: number
    by_provider: FundIncomeRow[]
  }
  consumed_usd: number
  refunded_usd: number
  net_consumed_usd: number
  cost_mode: string
  cost_unit_price: number
  cost_ratio: number
  cost_total: number
  cost_by_model: FundModelCostRow[]
  realized_profit: number
  user_remaining_usd: number
  future_cost: number
  extra_income: number
  withdrawn: number
  upstream_spent: number
  adjustment: number
  book_balance: number
  available_profit: number
  reserved_principal: number
  monthly: FundMonthlyRow[]
}

export interface FundUpstreamRatioData {
  name: string
  data: Record<string, unknown>
}

export interface DeriveFundModelCostsResult {
  updated: number
  kept_manual: number
}

// ============================================================================
// Dialog Types
// ============================================================================

export type FundDialogType = 'create' | 'update' | 'delete'
