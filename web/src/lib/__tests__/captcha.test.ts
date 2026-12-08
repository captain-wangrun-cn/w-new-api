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
import { describe, expect, it, vi } from 'vitest'

import { login } from '@/features/auth/api'
import { performCheckin } from '@/features/profile/api'
import { api } from '@/lib/api'
import {
  buildCaptchaParams,
  getCaptchaConfig,
  isCaptchaError,
} from '@/lib/captcha'

describe('getCaptchaConfig', () => {
  it('requires no captcha when the site enables none', () => {
    expect(getCaptchaConfig({})).toBeNull()
    expect(getCaptchaConfig(null)).toBeNull()
    expect(getCaptchaConfig(undefined)).toBeNull()
  })

  it('selects Turnstile with its site key', () => {
    expect(
      getCaptchaConfig({ turnstile_check: true, turnstile_site_key: 'site' })
    ).toEqual({ provider: 'turnstile', siteKey: 'site' })
  })

  it('treats a provider without its client settings as disabled', () => {
    expect(getCaptchaConfig({ turnstile_check: true })).toBeNull()
    expect(
      getCaptchaConfig({
        aliyun_captcha_check: true,
        aliyun_captcha_prefix: 'prefix',
      })
    ).toBeNull()
  })

  it('selects Aliyun Captcha with its client settings and a default region', () => {
    expect(
      getCaptchaConfig({
        aliyun_captcha_check: true,
        aliyun_captcha_prefix: 'prefix',
        aliyun_captcha_scene_id: 'scene',
      })
    ).toEqual({
      provider: 'aliyun',
      region: 'cn',
      prefix: 'prefix',
      sceneId: 'scene',
    })
    const config = getCaptchaConfig({
      aliyun_captcha_check: true,
      aliyun_captcha_region: 'sgp',
      aliyun_captcha_prefix: 'prefix',
      aliyun_captcha_scene_id: 'scene',
    })
    expect(config).toEqual({
      provider: 'aliyun',
      region: 'sgp',
      prefix: 'prefix',
      sceneId: 'scene',
    })
  })
})

describe('buildCaptchaParams', () => {
  it('sends nothing without a credential', () => {
    expect(buildCaptchaParams()).toEqual({})
    expect(buildCaptchaParams(undefined)).toEqual({})
    expect(buildCaptchaParams({ provider: 'aliyun', token: '' })).toEqual({})
  })

  it('gives each provider its own parameter', () => {
    expect(
      buildCaptchaParams({ provider: 'aliyun', token: 'aliyun-param' })
    ).toEqual({ captcha: 'aliyun-param' })
    expect(
      buildCaptchaParams({ provider: 'turnstile', token: 'turnstile-token' })
    ).toEqual({ turnstile: 'turnstile-token' })
  })

  it('carries the credential in the query of the protected requests', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} })
    const credential = { provider: 'aliyun' as const, token: 'param' }

    await login({
      username: 'user',
      password: 'password',
      captcha: credential,
    })
    await performCheckin(credential)
    await performCheckin()

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/api/user/login',
      expect.anything(),
      expect.objectContaining({ params: { captcha: 'param' } })
    )
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/api/user/checkin',
      undefined,
      expect.objectContaining({ params: { captcha: 'param' } })
    )
    expect(post).toHaveBeenNthCalledWith(
      3,
      '/api/user/checkin',
      undefined,
      expect.objectContaining({ params: {} })
    )
  })
})

describe('isCaptchaError', () => {
  it.each([
    [null, false],
    ['Turnstile token is empty', false],
    [{}, false],
    [{ message: 'Invalid password' }, false],
    [{ success: false, message: 'Turnstile token is empty' }, true],
    [
      {
        message_key:
          'Aliyun Captcha verification failed, please refresh and try again!',
      },
      true,
    ],
    [
      { message_key: 'Invalid parameters', message: 'Turnstile token 为空' },
      false,
    ],
  ])('classifies %j as a captcha error: %s', (response, expected) => {
    expect(isCaptchaError(response)).toBe(expected)
  })
})
