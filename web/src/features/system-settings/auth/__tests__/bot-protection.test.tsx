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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance, type i18n } from 'i18next'
import { useState, type ComponentProps } from 'react'
import { I18nextProvider } from 'react-i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import zhTW from '@/i18n/locales/zh-TW.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { BotProtectionSection } from '../bot-protection-section'

const defaults: ComponentProps<typeof BotProtectionSection>['defaultValues'] = {
  TurnstileCheckEnabled: false,
  TurnstileSiteKey: 'turnstile-site',
  TurnstileSecretKey: '',
  AliyunCaptchaCheckEnabled: false,
  AliyunCaptchaRegion: 'cn',
  AliyunCaptchaPrefix: '',
  AliyunCaptchaSceneId: '',
  AliyunCaptchaAccessKeyId: '',
  AliyunCaptchaAccessKeySecret: '',
}

const aliyunSettings = {
  AliyunCaptchaPrefix: 'prefix',
  AliyunCaptchaSceneId: 'scene',
  AliyunCaptchaAccessKeyId: 'ak-id',
}

let testI18n: i18n

function Fixture(props: { values?: Partial<typeof defaults> }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  )

  return (
    <I18nextProvider i18n={testI18n}>
      <QueryClientProvider client={client}>
        <div ref={setContainer} />
        <SettingsPageProvider actionsContainer={container}>
          <BotProtectionSection
            defaultValues={{ ...defaults, ...props.values }}
          />
        </SettingsPageProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}

async function renderSettings(values?: Partial<typeof defaults>) {
  const route = createRootRoute({
    component: () => <Fixture values={values} />,
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
}

function savedOptions() {
  return vi.mocked(api.put).mock.calls.map(([, request]) => request)
}

beforeEach(async () => {
  testI18n = createInstance()
  await testI18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: {} }, zh, 'zh-TW': zhTW },
    interpolation: { escapeValue: false },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

describe('Bot protection settings', () => {
  it('shows Turnstile and Aliyun Captcha in the same section', async () => {
    await renderSettings({ TurnstileCheckEnabled: true })

    expect(
      screen.getByRole('switch', { name: 'Enable Turnstile' })
    ).toBeChecked()
    expect(
      screen.getByRole('switch', { name: 'Enable Aliyun Captcha' })
    ).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Site Key' })).toHaveValue(
      'turnstile-site'
    )
    expect(
      screen.getByRole('combobox', { name: 'Instance Region' })
    ).toHaveTextContent('Mainland China (cn)')
  })

  it('turns Turnstile off when Aliyun Captcha is turned on', async () => {
    const user = userEvent.setup()
    await renderSettings({
      TurnstileCheckEnabled: true,
      ...aliyunSettings,
    })
    await user.click(
      screen.getByRole('switch', { name: 'Enable Aliyun Captcha' })
    )

    expect(
      screen.getByRole('switch', { name: 'Enable Turnstile' })
    ).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))

    // The server refuses a second enabled provider, so the switch-off goes first.
    expect(savedOptions()).toEqual([
      { key: 'TurnstileCheckEnabled', value: false },
      { key: 'AliyunCaptchaCheckEnabled', value: true },
    ])
  })

  it('refuses to enable Aliyun Captcha without its client settings', async () => {
    const user = userEvent.setup()
    await renderSettings()
    await user.click(
      screen.getByRole('switch', { name: 'Enable Aliyun Captcha' })
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(
      await screen.findByText(
        'Instance Prefix is required to enable Aliyun Captcha'
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText('Scene ID is required to enable Aliyun Captcha')
    ).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('saves an edited setting without sending the secret it does not show', async () => {
    const user = userEvent.setup()
    await renderSettings(aliyunSettings)
    await user.type(screen.getByRole('textbox', { name: 'Scene ID' }), '-2')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(savedOptions()).toEqual([
      { key: 'AliyunCaptchaSceneId', value: 'scene-2' },
    ])
  })
})
