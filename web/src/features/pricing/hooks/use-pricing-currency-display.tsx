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
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useMediaQuery } from '@/hooks/use-media-query'
import {
  DEFAULT_PRICING_CONVERSION,
  useSystemConfigStore,
} from '@/stores/system-config-store'

/**
 * Shared display preference for model marketplace prices.
 *
 * `converted` selects which conversion the price formatters apply: false
 * renders the toolbar selection (standard site-currency prices), true renders
 * the marketplace target currency. `fading` is true while the shared price
 * container is fading between the two; it drives the CSS opacity only.
 */
export interface PricingCurrencyDisplayPreference {
  converted: boolean
  fading: boolean
}

export const PRICING_CURRENCY_ROTATION_INTERVAL_MS = 4000
export const PRICING_CURRENCY_FADE_MS = 250

export const PricingCurrencyDisplayContext =
  createContext<PricingCurrencyDisplayPreference>({
    converted: false,
    fading: false,
  })

export function usePricingCurrencyDisplayPreference(): PricingCurrencyDisplayPreference {
  return useContext(PricingCurrencyDisplayContext)
}

/**
 * Drive the shared price-area rotation with a single timer at the Pricing
 * entry so every price component switches in sync.
 *
 * Rotation runs only before a user selects a price mode, when conversion is
 * enabled, the tab is visible and reduced motion is not requested. A manual
 * selection cancels both the interval and any pending fade immediately.
 */
export function usePricingCurrencyRotation(
  manualShowRechargePrice: boolean,
  priceDisplaySelected = false
): PricingCurrencyDisplayPreference {
  const pricingConversion =
    useSystemConfigStore((state) => state.config.pricingConversion) ??
    DEFAULT_PRICING_CONVERSION
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const rotationAllowed =
    pricingConversion.enabled === true &&
    !manualShowRechargePrice &&
    !priceDisplaySelected &&
    reducedMotion !== true

  const [converted, setConverted] = useState(false)
  const [fading, setFading] = useState(false)
  const [previousRotationAllowed, setPreviousRotationAllowed] =
    useState(rotationAllowed)
  const hideTimerRef = useRef<number | undefined>(undefined)

  // Reset during the preference change, before descendants see an old phase.
  if (previousRotationAllowed !== rotationAllowed) {
    setPreviousRotationAllowed(rotationAllowed)
    setConverted(false)
    setFading(false)
  }

  useEffect(() => {
    if (!rotationAllowed) return
    let mounted = true
    const clearPendingHide = () => {
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current)
        hideTimerRef.current = undefined
      }
    }
    const resetDisplay = () => {
      clearPendingHide()
      if (mounted) {
        setConverted(false)
        setFading(false)
      }
    }
    const tick = () => {
      if (document.visibilityState === 'hidden') return
      if (hideTimerRef.current !== undefined) return
      setFading(true)
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = undefined
        if (!mounted) return
        setConverted((current) => !current)
        setFading(false)
      }, PRICING_CURRENCY_FADE_MS)
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') resetDisplay()
    }
    const toggleTimer = window.setInterval(
      tick,
      PRICING_CURRENCY_ROTATION_INTERVAL_MS
    )
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      mounted = false
      window.clearInterval(toggleTimer)
      clearPendingHide()
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [rotationAllowed])

  return useMemo(
    () => ({
      converted: rotationAllowed && converted,
      fading: rotationAllowed && fading,
    }),
    [converted, fading, rotationAllowed]
  )
}
