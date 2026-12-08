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
import { UpstreamQuotaConnectionSection } from '../upstream-quota-connection-section'

let client: QueryClient
function Fixture() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setActions} />
      <SettingsPageProvider actionsContainer={actions}>
        <UpstreamQuotaConnectionSection
          baseURL='http://localhost:8317'
          refreshSeconds={300}
          keyConfigured
        />
      </SettingsPageProvider>
    </>
  )
}
async function renderForm() {
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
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
describe('CPA console connection', () => {
  it('keeps the saved key when changing only the interval', async () => {
    const user = userEvent.setup()
    await renderForm()
    const interval = screen.getByRole('spinbutton', {
      name: 'Quota refresh interval (seconds)',
    })
    await user.clear(interval)
    await user.type(interval, '120')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      key: 'console_setting.upstream_quota_refresh_seconds',
      value: 120,
    })
    expect(screen.getByLabelText('CPA management key')).toHaveValue('')
  })
  it('saves a new secret and clears it from the reset baseline', async () => {
    const user = userEvent.setup()
    await renderForm()
    const key = screen.getByLabelText('CPA management key')
    await user.type(key, 'replacement-key')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(key).toHaveValue(''))
    expect(vi.mocked(api.put).mock.calls[0][1]).toEqual({
      key: 'console_setting.upstream_quota_api_key',
      value: 'replacement-key',
    })
    expect(JSON.stringify(window.localStorage)).not.toContain('replacement-key')
    expect(
      JSON.stringify(
        client
          .getMutationCache()
          .getAll()
          .map((mutation) => mutation.state.variables)
      )
    ).not.toContain('replacement-key')
  })
  it('rejects a URL with credentials and retains a key after a failed save', async () => {
    const user = userEvent.setup()
    await renderForm()
    const address = screen.getByRole('textbox', {
      name: 'CPA management address',
    })
    await user.clear(address)
    await user.type(address, 'http://user:password@localhost:8317')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(address).toHaveAttribute('aria-invalid', 'true'))
    expect(api.put).not.toHaveBeenCalled()
    await user.clear(address)
    await user.type(address, 'http://localhost:8317')
    await user.type(
      screen.getByLabelText('CPA management key'),
      'replacement-key'
    )
    vi.mocked(api.put).mockRejectedValueOnce(new Error('save failed'))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(screen.getByLabelText('CPA management key')).toHaveValue(
      'replacement-key'
    )
  })
})
