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

import { parseQuotaFromDollars } from '@/lib/format'

import type { LotteryInput } from '../api'

export const USAGE_WINDOW_UNIT_SECONDS = {
  minutes: 60,
  hours: 3600,
  days: 86400,
} as const
export const MAX_USAGE_WINDOW_SECONDS = 3650 * 86400

export const lotteryFormSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(2000),
    startsAt: z.date(),
    endsAt: z.date(),
    guaranteedWin: z.boolean(),
    ticketAmount: z.number().min(0).finite(),
    minUsedAmount: z.number().min(0).finite(),
    minRecentUsedAmount: z.number().min(0).finite(),
    recentWindowValue: z.number().int().min(1).finite(),
    recentWindowUnit: z.enum(['minutes', 'hours', 'days']),
    bypassUsageForNewUsers: z.boolean(),
    prizes: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(100),
          amount: z.number().positive().finite(),
          quantity: z.number().int().min(1).max(1000000),
          probability: z.number().min(0.01).max(100),
        })
      )
      .min(1)
      .max(20),
  })
  .superRefine((value, ctx) => {
    if (
      value.endsAt <= value.startsAt ||
      value.endsAt.getTime() <= Date.now()
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'End time must be after start time and now',
        path: ['endsAt'],
      })
    }
    if (
      !value.guaranteedWin &&
      value.prizes.reduce(
        (sum, prize) => sum + Math.round(prize.probability * 100),
        0
      ) > 10000
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Total winning probability cannot exceed 100%',
        path: ['prizes'],
      })
    }
    if (value.ticketAmount > 0) {
      const ticketQuota = parseQuotaFromDollars(value.ticketAmount)
      if (ticketQuota <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Ticket amount is too small',
          path: ['ticketAmount'],
        })
      } else if (ticketQuota > Number.MAX_SAFE_INTEGER) {
        ctx.addIssue({
          code: 'custom',
          message: 'Ticket amount exceeds the wallet limit',
          path: ['ticketAmount'],
        })
      }
    }
    if (value.minUsedAmount > 0) {
      const minUsedQuota = parseQuotaFromDollars(value.minUsedAmount)
      if (minUsedQuota <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Minimum usage amount is too small',
          path: ['minUsedAmount'],
        })
      } else if (minUsedQuota > Number.MAX_SAFE_INTEGER) {
        ctx.addIssue({
          code: 'custom',
          message: 'Minimum usage amount exceeds the wallet limit',
          path: ['minUsedAmount'],
        })
      }
    }
    if (value.minRecentUsedAmount > 0) {
      const minRecentUsedQuota = parseQuotaFromDollars(
        value.minRecentUsedAmount
      )
      if (minRecentUsedQuota <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Minimum recent usage amount is too small',
          path: ['minRecentUsedAmount'],
        })
      } else if (minRecentUsedQuota > Number.MAX_SAFE_INTEGER) {
        ctx.addIssue({
          code: 'custom',
          message: 'Minimum recent usage amount exceeds the wallet limit',
          path: ['minRecentUsedAmount'],
        })
      }
      const windowSeconds =
        value.recentWindowValue *
        USAGE_WINDOW_UNIT_SECONDS[value.recentWindowUnit]
      if (
        !Number.isSafeInteger(windowSeconds) ||
        windowSeconds <= 0 ||
        windowSeconds > MAX_USAGE_WINDOW_SECONDS
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Recent usage time window exceeds the maximum allowed range',
          path: ['recentWindowValue'],
        })
      }
    }
    for (const [index, prize] of value.prizes.entries()) {
      if (parseQuotaFromDollars(prize.amount) <= 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Prize amount is too small',
          path: ['prizes', index, 'amount'],
        })
      }
    }
  })
export type LotteryFormValues = z.infer<typeof lotteryFormSchema>
export function lotteryFormToInput(value: LotteryFormValues): LotteryInput {
  const minUsedQuota = parseQuotaFromDollars(value.minUsedAmount)
  const minRecentUsedQuota = parseQuotaFromDollars(value.minRecentUsedAmount)
  const recentUsedQuotaWindowSeconds =
    minRecentUsedQuota > 0
      ? value.recentWindowValue *
        USAGE_WINDOW_UNIT_SECONDS[value.recentWindowUnit]
      : 0
  return {
    name: value.name,
    description: value.description,
    starts_at: Math.floor(value.startsAt.getTime() / 1000),
    ends_at: Math.floor(value.endsAt.getTime() / 1000),
    enabled: true,
    guaranteed_win: value.guaranteedWin,
    ticket_quota: parseQuotaFromDollars(value.ticketAmount),
    min_used_quota: minUsedQuota,
    used_quota_window_seconds: 0,
    min_recent_used_quota: minRecentUsedQuota,
    recent_used_quota_window_seconds: recentUsedQuotaWindowSeconds,
    bypass_usage_for_new_users:
      minRecentUsedQuota > 0 ? value.bypassUsageForNewUsers : false,
    prizes: value.prizes.map((prize) => ({
      name: prize.name,
      quota: parseQuotaFromDollars(prize.amount),
      quantity: prize.quantity,
      probability: Math.round(prize.probability * 100),
    })),
  }
}
