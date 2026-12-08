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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatConvertedBillingCurrencyFromUSD } from '@/lib/currency'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { SettingsPageProvider } from '../components/settings-page-context'
import { PricingSection } from '../general/pricing-section'

let client: QueryClient
const defaults = {
  QuotaPerUnit: 500000,
  USDExchangeRate: 7,
  DisplayInCurrencyEnabled: true,
  DisplayTokenStatEnabled: true,
  general_setting: {
    quota_display_type: 'USD' as const,
    custom_currency_symbol: '¤',
    custom_currency_exchange_rate: 1,
    pricing_conversion_enabled: false,
    pricing_currency_symbol: '¥',
    pricing_currency_rate: 1,
  },
}

function Fixture(props: { defaultRate: number }) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setActions} />
      <SettingsPageProvider actionsContainer={actions}>
        <PricingSection
          defaultValues={{
            ...defaults,
            general_setting: {
              ...defaults.general_setting,
              pricing_currency_rate: props.defaultRate,
            },
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

async function renderSettings(defaultRate = 1) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <Fixture defaultRate={defaultRate} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

describe('marketplace conversion settings', () => {
  it('saves the independent currency and rate without changing payment or billing fields', async () => {
    const user = userEvent.setup()
    await renderSettings()
    await user.click(
      await screen.findByRole('switch', {
        name: 'Model marketplace conversion',
      })
    )
    const symbol = screen.getByRole('textbox', {
      name: 'Marketplace target currency symbol',
    })
    const rate = screen.getByRole('spinbutton', {
      name: 'Site currency units per target currency unit',
    })
    await user.clear(symbol)
    await user.type(symbol, 'HK$')
    fireEvent.change(rate, { target: { value: '2.5' } })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
    const requests = vi.mocked(api.put).mock.calls.map(([, body]) => body)
    expect(requests).toEqual(
      expect.arrayContaining([
        { key: 'general_setting.pricing_conversion_enabled', value: 'true' },
        { key: 'general_setting.pricing_currency_symbol', value: 'HK$' },
        { key: 'general_setting.pricing_currency_rate', value: '0.4' },
      ])
    )
    expect(
      screen.getByRole('spinbutton', { name: 'USD Exchange Rate' })
    ).toHaveValue(7)
  })

  it('shows the inverse of an existing stored rate and leaves it unchanged when saving another field', async () => {
    const user = userEvent.setup()
    await renderSettings(0.004)
    expect(
      await screen.findByRole('spinbutton', {
        name: 'Site currency units per target currency unit',
      })
    ).toHaveValue(250)
    await user.click(
      screen.getByRole('switch', { name: 'Model marketplace conversion' })
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      key: 'general_setting.pricing_conversion_enabled',
      value: 'true',
    })
  })

  it('converts the entered site-units rate to reciprocal storage and divides model prices', async () => {
    const user = userEvent.setup()
    await renderSettings()
    const rate = await screen.findByRole('spinbutton', {
      name: 'Site currency units per target currency unit',
    })
    fireEvent.change(rate, { target: { value: '250' } })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    const request = vi.mocked(api.put).mock.calls[0][1] as {
      key: string
      value: string
    }
    expect(request).toEqual({
      key: 'general_setting.pricing_currency_rate',
      value: '0.004',
    })
    useSystemConfigStore.getState().setConfig({
      currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
      pricingConversion: {
        enabled: true,
        symbol: '¥',
        rate: Number(request.value),
      },
    })
    expect(
      formatConvertedBillingCurrencyFromUSD(250, {
        locale: 'en',
        abbreviate: false,
      })
    ).toBe('¥ 1')
    expect(
      formatConvertedBillingCurrencyFromUSD(2, {
        locale: 'en',
        abbreviate: false,
      })
    ).toBe('¥ 0.008')
  })

  it('rejects a zero conversion rate and does not save it', async () => {
    const user = userEvent.setup()
    await renderSettings()
    const rate = await screen.findByRole('spinbutton', {
      name: 'Site currency units per target currency unit',
    })
    fireEvent.change(rate, { target: { value: '0' } })
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(rate).toHaveAttribute('aria-invalid', 'true'))
    expect(
      screen.getByText('Conversion rate must be between 0.000001 and 1000000')
    ).toBeVisible()
    expect(api.put).not.toHaveBeenCalled()
  })
})
