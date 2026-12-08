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
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  formatCurrencyFromUSD,
  formatLocalCurrencyAmount,
} from '@/lib/currency'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import type { PricingModel } from '../../types'
import {
  formatDynamicUnitPrice,
  formatTaskUsageUnitPrice,
} from '../dynamic-price'
import {
  formatFixedPrice,
  formatGroupPrice,
  formatPrice,
  formatRequestPrice,
} from '../price'

const model: PricingModel = {
  id: 1,
  model_name: 'example',
  quota_type: 0,
  model_ratio: 1,
  completion_ratio: 2,
  cache_ratio: 0.1,
  enable_groups: ['default'],
  group_ratio: { default: 1 },
}

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})
afterEach(() => {
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

describe('marketplace display-only conversion', () => {
  test.each([
    { type: 'USD' as const, expected: 'HK$ 2' },
    { type: 'CNY' as const, expected: 'HK$ 14' },
    { type: 'CUSTOM' as const, expected: 'HK$ 6' },
    { type: 'TOKENS' as const, expected: 'HK$ 2' },
  ])(
    '$type recharge applies the payment ratio before converting the display currency',
    ({ type, expected }) => {
      useSystemConfigStore.getState().setConfig({
        currency: {
          ...DEFAULT_CURRENCY_CONFIG,
          quotaDisplayType: type,
          usdExchangeRate: 7,
          customCurrencyExchangeRate: 3,
        },
        pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
      })
      expect(formatPrice(model, 'input', 'M', true, 3.5, 7)).toBe(expected)
      expect(
        formatGroupPrice(model, 'default', 'input', 'M', true, 3.5, 7, {
          default: 1,
        })
      ).toBe(expected)
      expect(
        formatDynamicUnitPrice(2, {
          tokenUnit: 'M',
          showRechargePrice: true,
          priceRate: 3.5,
          usdExchangeRate: 7,
        })
      ).toBe(expected)
      expect(
        formatTaskUsageUnitPrice(2, {
          tokenUnit: 'M',
          showRechargePrice: true,
          priceRate: 3.5,
          usdExchangeRate: 7,
        })
      ).toBe(expected)
      const requestModel = { ...model, quota_type: 1, model_price: 2 }
      expect(formatRequestPrice(requestModel, true, 3.5, 7)).toBe(expected)
      expect(
        formatFixedPrice(requestModel, 'default', true, 3.5, 7, { default: 1 })
      ).toBe(expected)
    }
  )

  test('disabled conversion keeps existing recharge prices while enabled standard display stays unchanged', () => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CNY',
        usdExchangeRate: 7,
      },
    })
    expect(formatPrice(model, 'input', 'M', true, 3.5, 7)).toBe('¥7')
    useSystemConfigStore.getState().setConfig({
      pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
    })
    expect(formatPrice(model, 'input', 'M', false, 4, 7)).toBe('¥14')
    expect(formatCurrencyFromUSD(2)).toBe('¥14')
    expect(formatLocalCurrencyAmount(2)).toBe('¥2')
  })

  test('free static and dynamic prices remain zero rather than missing', () => {
    useSystemConfigStore.getState().setConfig({
      pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
    })
    expect(formatPrice({ ...model, model_ratio: 0 }, 'input', 'M', true)).toBe(
      'HK$ 0'
    )
    expect(
      formatDynamicUnitPrice(0, { tokenUnit: 'M', showRechargePrice: true })
    ).toBe('HK$ 0')
    expect(
      formatRequestPrice({ ...model, quota_type: 1, model_price: 0 }, true)
    ).toBe('HK$ 0')
  })

  test('token unit division and group ratios still apply before the display conversion', () => {
    useSystemConfigStore.getState().setConfig({
      pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
    })
    expect(
      formatGroupPrice(model, 'vip', 'cache', 'K', true, 3.5, 7, { vip: 3 })
    ).toBe('HK$ 0.0006')
    expect(
      formatPrice({ ...model, cache_ratio: undefined }, 'cache', 'M', true)
    ).toBe('-')
  })
})
