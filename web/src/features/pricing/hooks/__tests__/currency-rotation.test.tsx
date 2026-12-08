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
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

let reducedMotion = false
const media = new EventTarget()
const mediaQuery = window.matchMedia('(prefers-reduced-motion)')
Object.defineProperty(mediaQuery, 'matches', {
  configurable: true,
  get: () => reducedMotion,
})
mediaQuery.addEventListener = media.addEventListener.bind(media)
mediaQuery.removeEventListener = media.removeEventListener.bind(media)
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => mediaQuery,
})

const { usePricingCurrencyRotation } =
  await import('../use-pricing-currency-display')

function setReducedMotion(value: boolean) {
  act(() => {
    reducedMotion = value
    const event = new Event('change')
    Object.defineProperty(event, 'matches', { value })
    media.dispatchEvent(event)
  })
}

function setVisibility(value: 'hidden' | 'visible') {
  act(() => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(value)
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  window.localStorage.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  useSystemConfigStore.getState().setConfig({
    pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
  })
  setReducedMotion(false)
  setVisibility('visible')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  window.localStorage.clear()
})

describe('marketplace currency rotation', () => {
  test('starts in site currency and fades before switching all prices', () => {
    const hook = renderHook(() => usePricingCurrencyRotation(false))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    act(() => vi.advanceTimersByTime(4000))
    expect(hook.result.current).toEqual({ converted: false, fading: true })
    act(() => vi.advanceTimersByTime(250))
    expect(hook.result.current).toEqual({ converted: true, fading: false })
    act(() => vi.advanceTimersByTime(4000))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
  })

  test('manual recharge stops rotation and returning to standard starts in site currency', () => {
    const hook = renderHook(
      (manual: boolean) => usePricingCurrencyRotation(manual),
      {
        initialProps: false,
      }
    )
    act(() => vi.advanceTimersByTime(4250))
    expect(hook.result.current.converted).toBe(true)
    hook.rerender(true)
    act(() => vi.advanceTimersByTime(8000))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    hook.rerender(false)
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    act(() => vi.advanceTimersByTime(4250))
    expect(hook.result.current.converted).toBe(true)
  })

  test('disabling conversion cancels an in-progress fade and reenabling restarts cleanly', () => {
    const hook = renderHook(() => usePricingCurrencyRotation(false))
    act(() => vi.advanceTimersByTime(4000))
    expect(hook.result.current.fading).toBe(true)
    act(() =>
      useSystemConfigStore.getState().setConfig({
        pricingConversion: { enabled: false, symbol: 'HK$', rate: 2 },
      })
    )
    act(() => vi.advanceTimersByTime(250))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    act(() =>
      useSystemConfigStore.getState().setConfig({
        pricingConversion: { enabled: true, symbol: 'HK$', rate: 2 },
      })
    )
    expect(hook.result.current).toEqual({ converted: false, fading: false })
  })

  test('reduced motion disables automatic switching and restores a fresh site display', () => {
    const hook = renderHook(() => usePricingCurrencyRotation(false))
    act(() => vi.advanceTimersByTime(4250))
    setReducedMotion(true)
    act(() => vi.advanceTimersByTime(8000))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    setReducedMotion(false)
    expect(hook.result.current).toEqual({ converted: false, fading: false })
  })

  test('hiding the tab cancels the pending switch and skips hidden ticks', () => {
    const hook = renderHook(() => usePricingCurrencyRotation(false))
    act(() => vi.advanceTimersByTime(4000))
    setVisibility('hidden')
    act(() => vi.advanceTimersByTime(8250))
    expect(hook.result.current).toEqual({ converted: false, fading: false })
    setVisibility('visible')
    act(() => vi.advanceTimersByTime(4000))
    expect(hook.result.current.converted).toBe(true)
  })

  test.each([false, true])(
    'manual mode %s cancels a pending fade and stays pinned after returning to Standard',
    (recharge) => {
      const hook = renderHook(
        (props: { recharge: boolean; selected: boolean }) =>
          usePricingCurrencyRotation(props.recharge, props.selected),
        { initialProps: { recharge: false, selected: false } }
      )
      act(() => vi.advanceTimersByTime(4000))
      expect(hook.result.current.fading).toBe(true)
      hook.rerender({ recharge, selected: true })
      act(() => vi.advanceTimersByTime(20000))
      expect(hook.result.current).toEqual({ converted: false, fading: false })
      hook.rerender({ recharge: false, selected: true })
      setVisibility('hidden')
      setVisibility('visible')
      act(() => vi.advanceTimersByTime(20000))
      expect(hook.result.current).toEqual({ converted: false, fading: false })
    }
  )

  test('unmounting during a fade leaves no interval or pending callback', () => {
    const hook = renderHook(() => usePricingCurrencyRotation(false))
    act(() => vi.advanceTimersByTime(4000))
    hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
