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
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { QuotaDisplayNamesForm } from '../quota-display-names-form'

let client: QueryClient
function Fixture(props: { value: string }) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setActions} />
      <SettingsPageProvider actionsContainer={actions}>
        <QuotaDisplayNamesForm value={props.value} />
      </SettingsPageProvider>
    </>
  )
}
async function renderForm(value = '{}') {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Fixture value={value} /> }),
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
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('quota model display names', () => {
  it('saves a custom model name without changing filters or other names', async () => {
    const user = userEvent.setup()
    await renderForm('{"codex":"OpenAI"}')
    await user.type(
      screen.getByRole('textbox', { name: 'Gemini' }),
      ' 我的模型'
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      key: 'console_setting.upstream_quota_display_names',
      value: '{"codex":"OpenAI","gemini":"我的模型"}',
    })
  })
  it('clearing a custom name restores the default using an empty object', async () => {
    const user = userEvent.setup()
    await renderForm('{"gemini":"私有模型"}')
    await user.clear(screen.getByRole('textbox', { name: 'Gemini' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      key: 'console_setting.upstream_quota_display_names',
      value: '{}',
    })
  })
  it('rejects overlong display names and keeps failed saves editable', async () => {
    const user = userEvent.setup()
    await renderForm()
    const name = screen.getByRole('textbox', { name: 'Gemini' })
    await user.type(name, 'x'.repeat(41))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    expect(api.put).not.toHaveBeenCalled()
    await user.clear(name)
    await user.type(name, 'Custom Gemini')
    vi.mocked(api.put).mockRejectedValueOnce(new Error('save failed'))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(name).toHaveValue('Custom Gemini')
  })
})
