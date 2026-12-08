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
import type { TFunction } from 'i18next'

import type { StatusBadgeProps } from '@/components/status-badge'

// ============================================================================
// Fund Entry Types
// ============================================================================

export const FUND_ENTRY_TYPE = {
  INCOME_EXTRA: 'income_extra',
  PROFIT_WITHDRAW: 'profit_withdraw',
  UPSTREAM_RECHARGE: 'upstream_recharge',
  ADJUSTMENT: 'adjustment',
} as const

export type FundEntryTypeValue =
  (typeof FUND_ENTRY_TYPE)[keyof typeof FUND_ENTRY_TYPE]

// direction: 1 = cash inflow, -1 = cash outflow, 0 = signed amount as-is
// labelKey values are i18n keys; use t(config.labelKey) in components
export const FUND_ENTRY_TYPE_CONFIGS: Record<
  FundEntryTypeValue,
  Pick<StatusBadgeProps, 'variant'> & {
    labelKey: string
    value: FundEntryTypeValue
    direction: 1 | -1 | 0
  }
> = {
  [FUND_ENTRY_TYPE.INCOME_EXTRA]: {
    labelKey: 'Extra Income',
    variant: 'success',
    value: FUND_ENTRY_TYPE.INCOME_EXTRA,
    direction: 1,
  },
  [FUND_ENTRY_TYPE.PROFIT_WITHDRAW]: {
    labelKey: 'Profit Withdrawal',
    variant: 'warning',
    value: FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
    direction: -1,
  },
  [FUND_ENTRY_TYPE.UPSTREAM_RECHARGE]: {
    labelKey: 'Upstream Recharge',
    variant: 'info',
    value: FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
    direction: -1,
  },
  [FUND_ENTRY_TYPE.ADJUSTMENT]: {
    labelKey: 'Adjustment',
    variant: 'neutral',
    value: FUND_ENTRY_TYPE.ADJUSTMENT,
    direction: 0,
  },
} as const

export const FUND_ENTRY_TYPE_VALUES = Object.values(
  FUND_ENTRY_TYPE_CONFIGS
).map((config) => config.value) as `${FundEntryTypeValue}`[]

export function getFundEntryTypeOptions(t: TFunction) {
  return Object.values(FUND_ENTRY_TYPE_CONFIGS).map((config) => ({
    label: t(config.labelKey),
    value: config.value,
  }))
}

export function getFundEntryTypeConfig(entryType: string):
  | (Pick<StatusBadgeProps, 'variant'> & {
      labelKey: string
      value: FundEntryTypeValue
      direction: 1 | -1 | 0
    })
  | undefined {
  return FUND_ENTRY_TYPE_CONFIGS[entryType as FundEntryTypeValue]
}

// ============================================================================
// Cost Modes
// ============================================================================

export const FUND_COST_MODE = {
  UNIT_PRICE: 'unit_price',
  RATIO: 'ratio',
} as const

export const FUND_COST_MODE_VALUES = Object.values(
  FUND_COST_MODE
) as `${(typeof FUND_COST_MODE)[keyof typeof FUND_COST_MODE]}`[]

// ============================================================================
// Model Cost Sources
// ============================================================================

export const FUND_MODEL_COST_SOURCE = {
  MANUAL: 'manual',
  UPSTREAM: 'upstream',
} as const

// ============================================================================
// Validation Constants
// ============================================================================

export const FUND_ENTRY_VALIDATION = {
  NOTE_MAX_LENGTH: 255,
  AMOUNT_MAX: 1_000_000_000_000,
} as const

// ============================================================================
// Error Messages
// ============================================================================

// i18n keys; use t(ERROR_MESSAGES.xxx) when displaying
export const ERROR_MESSAGES = {
  LOAD_SUMMARY_FAILED: 'Failed to load fund summary',
  LOAD_ENTRIES_FAILED: 'Failed to load fund entries',
  CREATE_FAILED: 'Failed to create fund entry',
  UPDATE_FAILED: 'Failed to update fund entry',
  DELETE_FAILED: 'Failed to delete fund entry',
  CONFIG_UPDATE_FAILED: 'Failed to update fund configuration',
  LOAD_MODEL_COSTS_FAILED: 'Failed to load model costs',
  CREATE_MODEL_COST_FAILED: 'Failed to create model cost',
  UPDATE_MODEL_COST_FAILED: 'Failed to update model cost',
  DELETE_MODEL_COST_FAILED: 'Failed to delete model cost',
  FETCH_UPSTREAM_FAILED: 'Failed to fetch upstream pricing',
  DERIVE_FAILED: 'Failed to update model costs from upstream',
  AMOUNT_POSITIVE: 'Amount must be a positive number',
  ADJUSTMENT_NON_ZERO: 'Adjustment cannot be zero',
} as const

// ============================================================================
// Success Messages (i18n keys; use t(SUCCESS_MESSAGES.xxx) when displaying)
// ============================================================================

export const SUCCESS_MESSAGES = {
  ENTRY_CREATED: 'Fund entry created successfully',
  ENTRY_UPDATED: 'Fund entry updated successfully',
  ENTRY_DELETED: 'Fund entry deleted successfully',
  CONFIG_UPDATED: 'Fund configuration updated successfully',
  MODEL_COST_CREATED: 'Model cost created successfully',
  MODEL_COST_UPDATED: 'Model cost updated successfully',
  MODEL_COST_DELETED: 'Model cost deleted successfully',
} as const
