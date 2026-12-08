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
import { z } from 'zod'

import {
  FUND_ENTRY_TYPE,
  FUND_ENTRY_TYPE_CONFIGS,
  FUND_ENTRY_VALIDATION,
  ERROR_MESSAGES,
  type FundEntryTypeValue,
} from '../constants'
import type { FundEntry, FundEntryPayload } from '../types'

export function getFundEntryTypeLabelKey(entryType: string): string {
  return (
    FUND_ENTRY_TYPE_CONFIGS[entryType as FundEntryTypeValue]?.labelKey ??
    'Adjustment'
  )
}

export function getFundEntryFormSchema(t: TFunction) {
  return z
    .object({
      entry_type: z.enum([
        FUND_ENTRY_TYPE.INCOME_EXTRA,
        FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
        FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
        FUND_ENTRY_TYPE.ADJUSTMENT,
      ]),
      amount: z.number(),
      note: z.string().max(FUND_ENTRY_VALIDATION.NOTE_MAX_LENGTH).optional(),
      create_time: z.date().optional(),
    })
    .superRefine((values, ctx) => {
      const isAdjustment = values.entry_type === FUND_ENTRY_TYPE.ADJUSTMENT
      const isInvalid =
        !Number.isFinite(values.amount) ||
        (isAdjustment ? values.amount === 0 : values.amount <= 0)
      if (isInvalid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: isAdjustment
            ? t(ERROR_MESSAGES.ADJUSTMENT_NON_ZERO)
            : t(ERROR_MESSAGES.AMOUNT_POSITIVE),
        })
      }
    })
}

export type FundEntryFormValues = {
  entry_type: FundEntryTypeValue
  amount: number
  note?: string
  create_time?: Date
}

// ============================================================================
// Form Defaults
// ============================================================================

export const FUND_ENTRY_FORM_DEFAULT_VALUES: FundEntryFormValues = {
  entry_type: FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
  amount: 0,
  note: '',
  create_time: undefined,
}

// ============================================================================
// Form Data Transformation
// ============================================================================

export function transformFormDataToPayload(
  data: FundEntryFormValues
): FundEntryPayload {
  return {
    entry_type: data.entry_type,
    amount: data.amount,
    note: data.note ?? '',
    create_time: data.create_time
      ? Math.floor(data.create_time.getTime() / 1000)
      : Math.floor(Date.now() / 1000),
  }
}

export function transformEntryToFormDefaults(
  entry: FundEntry
): FundEntryFormValues {
  return {
    entry_type:
      FUND_ENTRY_TYPE_CONFIGS[entry.entry_type as FundEntryTypeValue]?.value ??
      FUND_ENTRY_TYPE.ADJUSTMENT,
    amount: entry.amount,
    note: entry.note,
    create_time:
      entry.create_time > 0 ? new Date(entry.create_time * 1000) : undefined,
  }
}
