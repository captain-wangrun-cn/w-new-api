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
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { UsageLogs } from '..'

const clients: QueryClient[] = []
afterEach(() => {
  clients.forEach((client) => client.clear())
  clients.length = 0
  useAuthStore.getState().auth.reset()
  localStorage.clear()
})

function renderLogs(role: number, section = 'common') {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 7, username: 'alice', role },
      accessToken: 'scope-test-token',
      accessExpiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  }))
  const requests: URL[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const request = new URL(String(url), 'http://localhost')
    requests.push(request)
    const data = request.pathname.endsWith('/stat')
      ? {
          quota: request.searchParams.has('exclude_self') ? 20 : 30,
          rpm: 1,
          tpm: 50,
        }
      : { items: [], total: 0, page: 1, page_size: 100 }
    if (
      !request.pathname.startsWith('/api/log') &&
      !['/api/mj', '/api/task'].includes(request.pathname)
    ) {
      return { data: { success: true, data: [] } }
    }
    return { data: { success: true, data } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  client.setQueryData(STATUS_QUERY_KEY, {})
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: UsageLogs,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({
      initialEntries: [`/usage-logs/${section}`],
    }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return requests
}

it('switches admin common logs to exclude-self and back without mixing request scopes', async () => {
  const requests = renderLogs(ROLE.ADMIN)
  const user = userEvent.setup()
  const excluded = await screen.findByRole('tab', { name: 'Exclude Mine' })
  await user.click(excluded)
  await waitFor(() => expect(excluded).toHaveAttribute('aria-selected', 'true'))
  await waitFor(() => {
    expect(
      requests.some(
        (r) =>
          r.pathname === '/api/log' &&
          r.searchParams.get('exclude_self') === 'true'
      )
    ).toBe(true)
    expect(
      requests.some(
        (r) =>
          r.pathname === '/api/log/stat' &&
          r.searchParams.get('exclude_self') === 'true'
      )
    ).toBe(true)
  })
  requests.length = 0
  await user.click(screen.getByRole('tab', { name: 'Only Mine' }))
  await waitFor(() =>
    expect(requests.some((r) => r.pathname === '/api/log/self')).toBe(true)
  )
  expect(
    requests
      .filter((r) => r.pathname.startsWith('/api/log'))
      .every((r) => !r.searchParams.has('exclude_self'))
  ).toBe(true)
  requests.length = 0
  await user.click(screen.getByRole('tab', { name: 'All' }))
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  )
  expect(requests.every((r) => !r.searchParams.has('exclude_self'))).toBe(true)
})

it.each([
  ['drawing', '/api/mj'],
  ['task', '/api/task'],
])(
  'excludes self on the %s list with server-side pagination',
  async (section, endpoint) => {
    const requests = renderLogs(ROLE.SUPER_ADMIN, section)
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Exclude Mine' })
    )
    await waitFor(() =>
      expect(
        requests.some(
          (r) =>
            r.pathname === endpoint &&
            r.searchParams.get('exclude_self') === 'true' &&
            r.searchParams.has('page_size')
        )
      ).toBe(true)
    )
  }
)

it('exports the exclude-self scope instead of all users', async () => {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { count: 0 } }) + '\n')
    )
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => 'blob:scope',
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: () => undefined,
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  renderLogs(ROLE.ADMIN)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('tab', { name: 'Exclude Mine' }))
  await user.click(screen.getByRole('button', { name: 'Export' }))
  const buttons = await screen.findAllByRole('button', {
    name: 'Export',
  })
  const exportButton = buttons.at(-1)
  if (!exportButton) throw new Error('Export button is missing')
  await user.click(exportButton)
  await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
  const request = new URL(String(fetchSpy.mock.calls[0][0]), 'http://localhost')
  expect(request.pathname).toBe('/api/log/export')
  expect(request.searchParams.get('exclude_self')).toBe('true')
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

it('does not offer other-user scopes to an ordinary user', async () => {
  const requests = renderLogs(ROLE.USER)
  await waitFor(() =>
    expect(requests.some((r) => r.pathname === '/api/log/self')).toBe(true)
  )
  expect(screen.queryByRole('tab', { name: 'Exclude Mine' })).toBeNull()
  expect(screen.queryByRole('tab', { name: 'Only Mine' })).toBeNull()
})
