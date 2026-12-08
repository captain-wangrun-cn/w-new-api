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
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useNotificationStore } from '@/stores/notification-store'

import { useNotifications } from '../use-notifications'

let client: QueryClient
beforeEach(() => {
  localStorage.clear()
  useNotificationStore.setState({
    lastReadNotice: '',
    readAnnouncementKeys: [],
    closedUntilDate: null,
  })
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
})
afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  localStorage.clear()
})
function wrapper(props: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}
function mockNotifications(
  notice: string,
  announcements: Record<string, unknown>[] = []
) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/notice') return { data: { success: true, data: notice } }
    if (url === '/api/status') {
      return {
        data: {
          success: true,
          data: { announcements_enabled: true, announcements },
        },
      }
    }
    throw new Error(`Unexpected request: ${url}`)
  })
}
it('automatically displays an unread notice and does not reopen it after reading and closing', async () => {
  mockNotifications('Important notice')
  const { result } = renderHook(useNotifications, { wrapper })
  await waitFor(() => expect(result.current.popoverOpen).toBe(true))
  expect(result.current.activeTab).toBe('notice')
  expect(useNotificationStore.getState().lastReadNotice).toBe(
    'Important notice'
  )
  act(() => result.current.closePopover())
  expect(result.current.popoverOpen).toBe(false)
  await act(() => client.invalidateQueries({ queryKey: ['notice'] }))
  expect(result.current.popoverOpen).toBe(false)
  await act(() =>
    client.setQueryData(['notice'], { success: true, data: 'Updated notice' })
  )
  await waitFor(() => expect(result.current.popoverOpen).toBe(true))
})
it('opens unread timeline announcements and persists their read state', async () => {
  mockNotifications('', [{ id: 1, content: 'Maintenance' }])
  const { result, unmount } = renderHook(useNotifications, { wrapper })
  await waitFor(() => expect(result.current.popoverOpen).toBe(true))
  expect(result.current.activeTab).toBe('announcements')
  expect(result.current.unreadCount).toBe(0)
  expect(useNotificationStore.getState().readAnnouncementKeys).toContain('id:1')
  act(() => result.current.closePopover())
  unmount()
  const remounted = renderHook(useNotifications, { wrapper })
  expect(remounted.result.current.popoverOpen).toBe(false)
})
it('does not automatically display empty or already-read content', async () => {
  useNotificationStore.setState({
    lastReadNotice: 'Old notice',
    readAnnouncementKeys: ['id:1'],
  })
  mockNotifications('Old notice', [{ id: 1, content: 'Old announcement' }])
  const { result } = renderHook(useNotifications, { wrapper })
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(result.current.popoverOpen).toBe(false)
  expect(result.current.unreadCount).toBe(0)
})
it('keeps an unseen notice unread when the timeline is manually opened', async () => {
  mockNotifications('Unread notice')
  const { result } = renderHook(useNotifications, { wrapper })
  act(() => result.current.openPopover('announcements'))
  await waitFor(() => expect(result.current.loading).toBe(false))
  expect(useNotificationStore.getState().lastReadNotice).toBe('')
  act(() => result.current.setActiveTab('notice'))
  expect(useNotificationStore.getState().lastReadNotice).toBe('Unread notice')
})
