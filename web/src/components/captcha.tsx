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
import type { CaptchaWidgetConfig } from '@/lib/captcha'

import { AliyunCaptcha } from './aliyun-captcha'
import { Turnstile } from './turnstile'

interface CaptchaProps {
  /** The provider the site requires, as returned by getCaptchaConfig. */
  config: CaptchaWidgetConfig
  /** Receives the credential the server verifies. */
  onVerify: (token: string) => void
  /** The credential is no longer usable. */
  onExpire?: () => void
  className?: string
}

/** The human verification widget of the provider the site is configured with. */
export function Captcha(props: CaptchaProps) {
  if (props.config.provider === 'aliyun') {
    return (
      <AliyunCaptcha
        region={props.config.region}
        prefix={props.config.prefix}
        sceneId={props.config.sceneId}
        onVerify={props.onVerify}
        onExpire={props.onExpire}
        className={props.className}
      />
    )
  }
  return (
    <Turnstile
      siteKey={props.config.siteKey}
      onVerify={props.onVerify}
      onExpire={props.onExpire}
      className={props.className}
    />
  )
}
