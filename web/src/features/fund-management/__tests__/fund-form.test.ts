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
import { describe, expect, test } from 'vitest'

import { FUND_ENTRY_TYPE } from '../constants'
import {
  getFundEntryFormSchema,
  transformEntryToFormDefaults,
  transformFormDataToPayload,
} from '../lib/fund-form'

const t = ((key: string) => key) as unknown as TFunction

describe('getFundEntryFormSchema', () => {
  const schema = getFundEntryFormSchema(t)

  test('accepts positive amounts for outflow and inflow types', () => {
    for (const entryType of [
      FUND_ENTRY_TYPE.INCOME_EXTRA,
      FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
      FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
    ]) {
      const result = schema.safeParse({
        entry_type: entryType,
        amount: 128.5,
        note: '',
      })
      expect(result.success, entryType).toBe(true)
    }
  })

  test('rejects zero and negative amounts for non-adjustment types', () => {
    for (const entryType of [
      FUND_ENTRY_TYPE.INCOME_EXTRA,
      FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
      FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
    ]) {
      for (const amount of [0, -10]) {
        const result = schema.safeParse({ entry_type: entryType, amount })
        expect(result.success, `${entryType} ${amount}`).toBe(false)
        if (!result.success) {
          const issue = result.error.issues.find(
            (item) => item.path[0] === 'amount'
          )
          expect(issue?.message).toBe('Amount must be a positive number')
        }
      }
    }
  })

  test('accepts signed non-zero adjustment and rejects zero', () => {
    expect(
      schema.safeParse({
        entry_type: FUND_ENTRY_TYPE.ADJUSTMENT,
        amount: -12.5,
      }).success
    ).toBe(true)
    expect(
      schema.safeParse({
        entry_type: FUND_ENTRY_TYPE.ADJUSTMENT,
        amount: 30,
      }).success
    ).toBe(true)

    const zero = schema.safeParse({
      entry_type: FUND_ENTRY_TYPE.ADJUSTMENT,
      amount: 0,
    })
    expect(zero.success).toBe(false)
    if (!zero.success) {
      const issue = zero.error.issues.find((item) => item.path[0] === 'amount')
      expect(issue?.message).toBe('Adjustment cannot be zero')
    }
  })

  test('rejects unknown entry types', () => {
    const result = schema.safeParse({ entry_type: 'gift', amount: 10 })
    expect(result.success).toBe(false)
  })
})

describe('transformFormDataToPayload', () => {
  test('converts the recorded date to unix seconds and defaults to now', () => {
    const recordedAt = new Date('2026-11-22T08:30:00')
    const payload = transformFormDataToPayload({
      entry_type: FUND_ENTRY_TYPE.PROFIT_WITHDRAW,
      amount: 200,
      note: 'skim',
      create_time: recordedAt,
    })
    expect(payload.create_time).toBe(Math.floor(recordedAt.getTime() / 1000))
    expect(payload.entry_type).toBe(FUND_ENTRY_TYPE.PROFIT_WITHDRAW)
    expect(payload.amount).toBe(200)
    expect(payload.note).toBe('skim')
  })

  test('falls back to the current time when no date is provided', () => {
    const before = Math.floor(Date.now() / 1000)
    const payload = transformFormDataToPayload({
      entry_type: FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
      amount: 350,
      note: '',
    })
    const after = Math.floor(Date.now() / 1000)
    expect(payload.create_time).toBeGreaterThanOrEqual(before)
    expect(payload.create_time).toBeLessThanOrEqual(after)
    expect(payload.note).toBe('')
  })
})

describe('transformEntryToFormDefaults', () => {
  test('maps a stored entry back to form values', () => {
    const createTime = 1_763_779_200
    const values = transformEntryToFormDefaults({
      id: 3,
      entry_type: FUND_ENTRY_TYPE.UPSTREAM_RECHARGE,
      amount: 350,
      note: 'top-up',
      create_time: createTime,
      operator_id: 1,
    })
    expect(values.entry_type).toBe(FUND_ENTRY_TYPE.UPSTREAM_RECHARGE)
    expect(values.amount).toBe(350)
    expect(values.note).toBe('top-up')
    expect(values.create_time).toEqual(new Date(createTime * 1000))
  })
})
