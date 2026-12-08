import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { usePricingData } from '../use-pricing-data'

afterEach(() => vi.restoreAllMocks())

test.each([
  { price: 1 / 300, usd_exchange_rate: 1 },
  { price: 0.0001, usd_exchange_rate: 1 },
  { price: 3.5, usd_exchange_rate: 7 },
])(
  'preserves positive recharge and exchange rates $price/$usd_exchange_rate',
  async (status) => {
    const client = new QueryClient()
    client.setQueryData(STATUS_QUERY_KEY, status)
    const wrapper = (props: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
    const { result, unmount } = renderHook(() => usePricingData(false), {
      wrapper,
    })
    expect(result.current.priceRate).toBe(status.price)
    expect(result.current.usdExchangeRate).toBe(status.usd_exchange_rate)
    unmount()
    client.clear()
  }
)

test('missing exchange rate does not cancel a discounted recharge price', () => {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, { price: 1 / 300 })
  const wrapper = (props: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  const { result, unmount } = renderHook(() => usePricingData(false), {
    wrapper,
  })
  expect(result.current.priceRate).toBe(1 / 300)
  expect(result.current.usdExchangeRate).toBe(1)
  unmount()
  client.clear()
})
