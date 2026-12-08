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
import i18next from 'i18next'
import { useCallback, useState } from 'react'
import { toast } from 'sonner'

import { useStatus } from '@/hooks/use-status'
import {
  getCaptchaConfig,
  type CaptchaCredential,
  type CaptchaWidgetConfig,
} from '@/lib/captcha'

/**
 * Hook for managing the human verification the site requires
 */
export function useCaptcha() {
  const { status } = useStatus()
  const [captchaToken, setCaptchaToken] = useState('')
  // A new value mounts a fresh widget, which replaces a credential that was already submitted.
  const [captchaWidgetKey, setCaptchaWidgetKey] = useState(0)

  const captchaConfig: CaptchaWidgetConfig | null = getCaptchaConfig(status)
  const isCaptchaRequired = captchaConfig !== null
  const captchaCredential: CaptchaCredential | undefined =
    captchaConfig && captchaToken
      ? { provider: captchaConfig.provider, token: captchaToken }
      : undefined

  /** Forget the current credential and mount a fresh widget. */
  const resetCaptcha = useCallback(() => {
    setCaptchaToken('')
    setCaptchaWidgetKey((current) => current + 1)
  }, [])

  /**
   * Validate that the credential is present when the site requires it
   */
  const validateCaptcha = (): boolean => {
    if (isCaptchaRequired && !captchaCredential) {
      toast.info(
        i18next.t(
          captchaConfig?.provider === 'aliyun'
            ? 'Please complete the human verification first'
            : 'Please wait a moment, human check is initializing...'
        )
      )
      return false
    }
    return true
  }

  return {
    isCaptchaRequired,
    captchaConfig,
    captchaCredential,
    setCaptchaToken,
    captchaWidgetKey,
    resetCaptcha,
    validateCaptcha,
  }
}
