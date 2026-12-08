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
*/
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type InitOptions = Parameters<NonNullable<Window['initAliyunCaptcha']>>[0]

const SDK_SELECTOR = 'script[src*="aliyunCaptcha"]'
const props = {
  region: 'cn',
  prefix: 'prefix',
  sceneId: 'scene',
  onVerify: vi.fn(),
  onExpire: vi.fn(),
}

function sdkScripts(): HTMLScriptElement[] {
  return [...document.querySelectorAll<HTMLScriptElement>(SDK_SELECTOR)]
}

// jsdom does not load the script, so the test reports the outcome itself.
async function finishLoading(script: HTMLScriptElement, failed = false) {
  await act(async () => {
    script.dispatchEvent(new Event(failed ? 'error' : 'load'))
  })
}

function latestInitOptions(): InitOptions {
  // The widget has initialized the SDK by the time this is called.
  const options = (
    window.initAliyunCaptcha as unknown as { mock: { calls: InitOptions[][] } }
  ).mock.calls.at(-1)?.[0]
  if (!options) throw new Error('initAliyunCaptcha was not called')
  return options
}

beforeEach(() => {
  vi.useFakeTimers()
  window.initAliyunCaptcha = vi.fn()
})

afterEach(() => {
  vi.useRealTimers()
  delete window.initAliyunCaptcha
  delete window.AliyunCaptchaConfig
  document.head.querySelectorAll(SDK_SELECTOR).forEach((script) => {
    script.remove()
  })
})

async function renderCaptcha() {
  vi.resetModules()
  const { AliyunCaptcha } = await import('@/components/aliyun-captcha')
  render(<AliyunCaptcha {...props} />)
}

describe('AliyunCaptcha', () => {
  it('configures the SDK with the instance and waits before the first verification', async () => {
    await renderCaptcha()
    expect(window.AliyunCaptchaConfig).toEqual({
      region: 'cn',
      prefix: 'prefix',
    })

    const button = screen.getByRole('button', {
      name: 'Initializing human verification...',
    })
    expect(button).toBeDisabled()
    expect(window.initAliyunCaptcha).not.toHaveBeenCalled()

    await finishLoading(sdkScripts()[0])

    const options = latestInitOptions()
    const placeholder = document.querySelector(
      '[id^="aliyun-captcha-element-"]'
    )
    expect(placeholder).not.toBeNull()
    expect(options).toMatchObject({
      SceneId: 'scene',
      region: 'cn',
      prefix: 'prefix',
      mode: 'popup',
      button: `#${button.id}`,
      element: `#${placeholder?.id}`,
      language: 'en',
    })
    act(() => options.getInstance({}))
    act(() => vi.advanceTimersByTime(1999))
    expect(button).toBeDisabled()
    act(() => vi.advanceTimersByTime(1))
    expect(button).toBeEnabled()
    expect(button).toHaveAccessibleName('Click to complete human verification')

    act(() => options.success('verify-param'))
    expect(props.onVerify).toHaveBeenCalledWith('verify-param')
    expect(button).toHaveAccessibleName('Verification passed')
  })

  it('hands over a fresh verification after the previous one expired', async () => {
    await renderCaptcha()
    await finishLoading(sdkScripts()[0])
    const options = latestInitOptions()
    act(() => options.success('first'))
    await act(async () => {
      vi.advanceTimersByTime(80_000)
    })

    expect(props.onExpire).toHaveBeenCalledTimes(1)
    expect(window.initAliyunCaptcha).toHaveBeenCalledTimes(2)
    expect(sdkScripts()).toHaveLength(1)
  })

  it('offers a retry when the SDK cannot be loaded', async () => {
    await renderCaptcha()
    await finishLoading(sdkScripts()[0], true)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Human verification failed to load.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await finishLoading(sdkScripts()[1])

    expect(window.initAliyunCaptcha).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the error state when the SDK reports one', async () => {
    await renderCaptcha()
    await finishLoading(sdkScripts()[0])
    act(() => latestInitOptions().onError({ code: 'Load failed' }))

    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})
