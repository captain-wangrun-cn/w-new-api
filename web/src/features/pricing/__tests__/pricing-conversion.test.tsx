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
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJSONStorage } from 'zustand/middleware'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { CachedPriceCell } from '../components/cached-price-cell'
import { DynamicPricingBreakdown } from '../components/dynamic-pricing-breakdown'
import { ModelCard } from '../components/model-card'
import { ModelPriceCell } from '../components/model-price-cell'
import type { PricingModel } from '../types'

function pricingModel(overrides: Partial<PricingModel> = {}): PricingModel {
  return {
    id: 1,
    model_name: 'example-model',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    group_ratio: { default: 1 },
    ...overrides,
  }
}

const originalStorage = useSystemConfigStore.persist.getOptions().storage

function enableConversion(symbol: string, rate: number) {
  act(() => {
    useSystemConfigStore
      .getState()
      .setConfig({ pricingConversion: { enabled: true, symbol, rate } })
  })
}

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() {
      return storage.size
    },
  })
  useSystemConfigStore.persist.setOptions({
    storage: createJSONStorage(() => localStorage),
  })
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
    pricingConversion: {
      enabled: false,
      symbol: '¥',
      rate: 1,
    },
  })
})

afterEach(() => {
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  vi.unstubAllGlobals()
  useSystemConfigStore.persist.setOptions({ storage: originalStorage })
})

describe('marketplace target currency conversion', () => {
  it('renders breakdown token tier prices in the target currency when conversion is enabled', () => {
    enableConversion('¥', 2)
    render(
      <DynamicPricingBreakdown
        billingExpr='tier("std", p * 2 + c * 6)'
        taskPriceOptions={{ showRechargePrice: true }}
      />
    )

    // Desktop table only (hidden sm:block is not hidden in jsdom, so both
    // copies exist; assert on the document text as a whole).
    expect(document.body.textContent).toContain('¥ 4')
    expect(document.body.textContent).toContain('¥ 12')
    expect(document.body.textContent).not.toContain('$2')
    expect(document.body.textContent).not.toContain('$6')
  })

  it('applies the legacy recharge rate to breakdown token prices when conversion is disabled', () => {
    act(() => {
      useSystemConfigStore.getState().setConfig({
        currency: {
          ...DEFAULT_CURRENCY_CONFIG,
          quotaDisplayType: 'CNY',
          usdExchangeRate: 7,
        },
      })
    })
    render(
      <DynamicPricingBreakdown
        billingExpr='tier("std", p * 2 + c * 6)'
        taskPriceOptions={{
          showRechargePrice: true,
          priceRate: 4,
          usdExchangeRate: 7,
        }}
      />
    )

    // 2 USD input × (4 recharge / 7 exchange) = 1.142857 USD → ×7 = ¥8
    expect(document.body.textContent).toContain('¥8')
    expect(document.body.textContent).not.toContain('¥14')
  })

  it('shows explicit zero token prices in the breakdown instead of a dash', () => {
    render(
      <DynamicPricingBreakdown billingExpr='len < 1000 ? tier("low", p * 1 + cr * 0 + c * 6) : tier("high", p * 2 + cr * 0.5 + c * 8)' />
    )

    expect(screen.getAllByText('$0').length).toBeGreaterThan(0)
  })

  it('refreshes dynamic card prices when the conversion config changes at runtime', () => {
    const model = pricingModel({
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("std", p * 2 + c * 6)',
    })
    render(<ModelCard model={model} onClick={vi.fn()} showRechargePrice />)
    expect(screen.getAllByText('$2').length).toBeGreaterThan(0)

    enableConversion('¥', 2)
    expect(screen.getAllByText('¥ 4').length).toBeGreaterThan(0)
    expect(screen.queryByText('$2')).not.toBeInTheDocument()
  })

  it('refreshes price cells and cache cells when the conversion config changes at runtime', () => {
    const model = pricingModel({
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("std", p * 2 + cr * 0.5 + c * 4)',
    })
    render(
      <>
        <ModelPriceCell model={model} options={{ showRechargePrice: true }} />
        <CachedPriceCell model={model} options={{ showRechargePrice: true }} />
      </>
    )
    expect(screen.getByTitle('2')).toBeInTheDocument()
    expect(screen.getByText('$0.5')).toBeInTheDocument()

    enableConversion('¥', 2)
    expect(screen.getByTitle('4')).toBeInTheDocument()
    expect(screen.getByText('¥ 1')).toBeInTheDocument()
    expect(screen.queryByText('$0.5')).not.toBeInTheDocument()
  })
})
