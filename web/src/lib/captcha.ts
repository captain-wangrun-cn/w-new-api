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
/**
 * Human verification for the anonymous routes (login, registration, password
 * reset, email verification) and check-in. The site uses one provider at a
 * time; the server enables at most one and verifies each with its own
 * middleware.
 */
export type CaptchaProvider = 'turnstile' | 'aliyun'

/** The provider the site requires and what its widget needs to initialize. */
export type CaptchaWidgetConfig =
  | { provider: 'turnstile'; siteKey: string }
  | {
      provider: 'aliyun'
      region: string
      prefix: string
      sceneId: string
    }

/** What the server verifies: the provider and the credential its widget produced. */
export interface CaptchaCredential {
  provider: CaptchaProvider
  token: string
}

/** The /api/status fields that select and configure the provider. */
export interface CaptchaStatusFields {
  turnstile_check?: boolean
  turnstile_site_key?: string
  aliyun_captcha_check?: boolean
  aliyun_captcha_region?: string
  aliyun_captcha_prefix?: string
  aliyun_captcha_scene_id?: string
}

const ALIYUN_CAPTCHA_DEFAULT_REGION = 'cn'

/**
 * The captcha the site requires, or null when it requires none. A provider
 * without its client settings counts as disabled because its widget could
 * not initialize.
 */
export function getCaptchaConfig(
  status: CaptchaStatusFields | null | undefined
): CaptchaWidgetConfig | null {
  if (
    status?.aliyun_captcha_check &&
    status.aliyun_captcha_prefix &&
    status.aliyun_captcha_scene_id
  ) {
    return {
      provider: 'aliyun',
      region: status.aliyun_captcha_region || ALIYUN_CAPTCHA_DEFAULT_REGION,
      prefix: status.aliyun_captcha_prefix,
      sceneId: status.aliyun_captcha_scene_id,
    }
  }
  if (status?.turnstile_check && status.turnstile_site_key) {
    return { provider: 'turnstile', siteKey: status.turnstile_site_key }
  }
  return null
}

/**
 * The query parameters that carry a credential to the server. Each provider
 * has its own parameter.
 */
export function buildCaptchaParams(credential?: CaptchaCredential): {
  turnstile?: string
  captcha?: string
} {
  if (!credential?.token) return {}
  if (credential.provider === 'aliyun') return { captcha: credential.token }
  return { turnstile: credential.token }
}

// The messages the captcha middlewares answer. `message` carries the English
// text or its server-side translation; `message_key` is the English key.
const CAPTCHA_ERROR_MARKERS = ['turnstile', 'captcha']

/** Whether a failed response is the server refusing the captcha credential. */
export function isCaptchaError(response: unknown): boolean {
  if (typeof response !== 'object' || response === null) return false
  const { message, message_key } = response as {
    message?: unknown
    message_key?: unknown
  }
  let text = ''
  if (typeof message_key === 'string') text = message_key
  else if (typeof message === 'string') text = message
  const lowered = text.toLowerCase()
  return CAPTCHA_ERROR_MARKERS.some((marker) => lowered.includes(marker))
}
