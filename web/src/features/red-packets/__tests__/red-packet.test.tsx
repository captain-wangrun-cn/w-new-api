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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { RedPacketPanel } from '..'
import type { RedPacket, RedPacketListResponse } from '../api'

let client: QueryClient
const originalAuth = useAuthStore.getState().auth
const originalSystemConfig = useSystemConfigStore.getState().config
const animations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (animations) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', animations)
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'alice', display_name: 'Alice', role: 1 },
    },
  })
  act(() => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '🍥',
        customCurrencyExchangeRate: 100,
        quotaPerUnit: 500000,
      },
    })
  })
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  useAuthStore.setState({ auth: originalAuth })
  act(() => {
    useSystemConfigStore.getState().setConfig(originalSystemConfig)
  })
})

const samplePacket: RedPacket = {
  id: 1,
  code: 'rp-code-1',
  sender_id: 2,
  packet_date: '2026-12-04',
  type: 'random',
  status: 'active',
  greeting: 'Happy coding!',
  total_quota: 3000000,
  remaining_quota: 3000000,
  total_count: 5,
  remaining_count: 5,
  claim_count: 0,
  created_at: 1796361124,
  sender_username: 'bob',
  sender_display_name: 'Bob',
  sender_avatar: '',
}

function mockListResponse(
  overrides?: Partial<RedPacketListResponse>
): RedPacketListResponse {
  return {
    items: [],
    total: 0,
    page: 1,
    page_size: 10,
    status: {
      enabled: true,
      min_amount: 600,
      min_quota: 3000000,
      max_amount: 6000,
      max_quota: 30000000,
      daily_limit: 1,
      max_count: 100,
      today_issued_count: 0,
      remaining_today: 1,
      can_issue_today: true,
      today_date: '2026-12-04',
    },
    subscription: {
      subscribed: false,
      has_email: true,
      email: 'alice@example.com',
    },
    ...overrides,
  }
}

describe('RedPacketPanel', () => {
  it('enforces minimum 🍥600 and maximum 🍥6000 and sends red packet when daily limit allows', async () => {
    const user = userEvent.setup()
    const onBalanceChange = vi.fn().mockResolvedValue(undefined)

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/status') {
        return {
          data: {
            success: true,
            data: {
              red_packet_enabled: true,
              quota_display_type: 'CUSTOM',
              custom_currency_symbol: '🍥',
              custom_currency_exchange_rate: 100,
              quota_per_unit: 500000,
            },
          },
        }
      }
      if (url === '/api/user/red-packets') {
        return { data: { success: true, data: mockListResponse() } }
      }
      if (url === '/api/user/red-packets/rp-code-1') {
        return {
          data: { success: true, data: { ...samplePacket, claims: [] } },
        }
      }
      return { data: { success: true, data: null } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: samplePacket },
    })

    render(
      <QueryClientProvider client={client}>
        <RedPacketPanel userQuota={50000000} onBalanceChange={onBalanceChange} />
      </QueryClientProvider>
    )

    const sendTrigger = await screen.findByRole('button', {
      name: 'Send Red Packet',
    })
    await waitFor(() => expect(sendTrigger).not.toBeDisabled())
    await user.click(sendTrigger)

    const amountInput = screen.getByLabelText(/Total amount/)
    await user.clear(amountInput)
    await user.type(amountInput, '500')

    const submitButtons = screen.getAllByRole('button', {
      name: 'Send Red Packet',
    })
    const dialogSubmit = submitButtons.at(-1)
    expect(dialogSubmit).toBeDefined()
    if (!dialogSubmit) return
    await user.click(dialogSubmit)

    expect(postSpy).not.toHaveBeenCalled()

    await user.clear(amountInput)
    await user.type(amountInput, '6001')
    await user.click(dialogSubmit)

    expect(postSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Equal Split' }))

    await user.clear(amountInput)
    await user.type(amountInput, '600')
    await user.click(dialogSubmit)

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/api/user/red-packets', {
        total_quota: 3000000,
        total_count: 10,
        type: 'fixed',
        greeting: '',
      })
    })
    expect(onBalanceChange).toHaveBeenCalled()
  })

  it('disables sending when today site-wide limit is reached and lets users claim', async () => {
    const user = userEvent.setup()
    const onBalanceChange = vi.fn().mockResolvedValue(undefined)

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/status') {
        return {
          data: {
            success: true,
            data: {
              red_packet_enabled: true,
              quota_display_type: 'CUSTOM',
              custom_currency_symbol: '🍥',
              custom_currency_exchange_rate: 100,
              quota_per_unit: 500000,
            },
          },
        }
      }
      if (url === '/api/user/red-packets') {
        return {
          data: {
            success: true,
            data: mockListResponse({
              items: [samplePacket],
              total: 1,
              status: {
                enabled: true,
                min_amount: 600,
                min_quota: 3000000,
                max_amount: 6000,
                max_quota: 30000000,
                daily_limit: 1,
                max_count: 100,
                today_issued_count: 1,
                remaining_today: 0,
                can_issue_today: false,
                today_date: '2026-12-04',
              },
            }),
          },
        }
      }
      if (url === '/api/user/red-packets/rp-code-1') {
        return {
          data: {
            success: true,
            data: {
              ...samplePacket,
              claims: [
                {
                  id: 10,
                  red_packet_id: 1,
                  user_id: 1,
                  quota_awarded: 600000,
                  created_at: 1796361130,
                  username: 'alice',
                  display_name: 'Alice',
                  avatar: '',
                },
              ],
            },
          },
        }
      }
      return { data: { success: true, data: null } }
    })

    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 10,
          red_packet_id: 1,
          user_id: 1,
          quota_awarded: 600000,
          created_at: 1796361130,
          username: 'alice',
          display_name: 'Alice',
          avatar: '',
        },
      },
    })

    render(
      <QueryClientProvider client={client}>
        <RedPacketPanel userQuota={10000000} onBalanceChange={onBalanceChange} />
      </QueryClientProvider>
    )

    const sendButton = await screen.findByRole('button', {
      name: 'Send Red Packet',
    })
    expect(sendButton).toBeDisabled()

    const claimButton = await screen.findByRole('button', { name: 'Claim' })
    await user.click(claimButton)

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/user/red-packets/rp-code-1/claim'
      )
    })
    expect(onBalanceChange).toHaveBeenCalled()
  })

  it('toggles email subscription and lets sender/admin cancel and refund', async () => {
    const user = userEvent.setup()
    const onBalanceChange = vi.fn().mockResolvedValue(undefined)
    useAuthStore.setState({
      auth: {
        ...originalAuth,
        user: { id: 1, username: 'alice', display_name: 'Alice', role: 10 },
      },
    })

    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/status') {
        return {
          data: {
            success: true,
            data: {
              red_packet_enabled: true,
              quota_display_type: 'CUSTOM',
              custom_currency_symbol: '🍥',
              custom_currency_exchange_rate: 100,
              quota_per_unit: 500000,
            },
          },
        }
      }
      if (url === '/api/user/red-packets') {
        return {
          data: {
            success: true,
            data: mockListResponse({
              items: [{ ...samplePacket, sender_id: 1 }],
              total: 1,
            }),
          },
        }
      }
      return { data: { success: true, data: null } }
    })

    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: {
          subscribed: true,
          has_email: true,
          email: 'alice@example.com',
        },
      },
    })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...samplePacket,
          sender_id: 1,
          status: 'cancelled',
          remaining_quota: 0,
          remaining_count: 0,
          refunded_quota: 3000000,
        },
      },
    })

    render(
      <QueryClientProvider client={client}>
        <RedPacketPanel userQuota={10000000} onBalanceChange={onBalanceChange} />
      </QueryClientProvider>
    )

    const switchEl = await screen.findByRole('switch', {
      name: /New red packet email alerts/i,
    })
    await user.click(switchEl)
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/user/red-packets/subscription', {
        subscribed: true,
      })
    })

    const cancelBtn = await screen.findByRole('button', {
      name: 'Cancel & Refund',
    })
    await user.click(cancelBtn)

    const confirmBtn = await screen.findByRole('button', {
      name: 'Confirm Cancel & Refund',
    })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/api/user/red-packets/rp-code-1/cancel',
        { release_daily_slot: false }
      )
    })
    expect(onBalanceChange).toHaveBeenCalled()
  })
})
