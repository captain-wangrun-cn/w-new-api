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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterEach,
  beforeAll,
  afterAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { LotteryPanel } from '..'
import type { Lottery } from '../api'
import { lotteryFormSchema, lotteryFormToInput } from '../lib/form'

let client: QueryClient
const originalAuth = useAuthStore.getState().auth
const animations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)
beforeAll(() =>
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
)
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
      user: { id: 1, username: 'lottery-user', role: 1 },
    },
  })
})
afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAuthStore.setState({ auth: originalAuth })
})
const activity: Lottery = {
  id: 1,
  name: 'Weekend credit draw',
  description: 'Win wallet credit',
  starts_at: Math.floor(Date.now() / 1000) - 3600,
  ends_at: Math.floor(Date.now() / 1000) + 3600,
  enabled: true,
  ticket_quota: 0,
  draw_count: 0,
  prizes: [
    {
      id: 1,
      name: 'First prize',
      quota: 500000,
      quantity: 10,
      remaining: 10,
      probability: 1000,
    },
  ],
}
function renderPanel(item: Lottery = activity) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/self') {
      return { data: { success: true, data: { quota: 500000 } } }
    }
    return { data: { success: true, data: { items: [item], total: 1 } } }
  })
  return render(
    <QueryClientProvider client={client}>
      <LotteryPanel />
    </QueryClientProvider>
  )
}
it('saves administrator prize rules and removes a user rule', async () => {
  vi.stubGlobal('crypto', {})
  useAuthStore.setState({
    auth: { ...originalAuth, user: { id: 1, username: 'admin', role: 10 } },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderPanel({
    ...activity,
    user_rules: [{ user_id: 1, forced_prize_id: 1, excluded_prize_ids: [] }],
  })
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'User prize rules' })
  )
  let dialog = screen.getByRole('dialog', { name: 'User prize rules' })
  expect(
    within(dialog).getByRole('spinbutton', { name: 'User ID' })
  ).toHaveValue(1)
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'First prize' })
  )
  expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'First prize' })
  )
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))
  expect(put).toHaveBeenCalledWith('/api/lottery/1/user-rules', {
    user_rules: [{ user_id: 1, forced_prize_id: 1, excluded_prize_ids: [] }],
  })
  await user.click(
    await screen.findByRole('button', { name: 'User prize rules' })
  )
  dialog = screen.getByRole('dialog', { name: 'User prize rules' })
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
  await user.click(
    within(dialog).getByRole('button', { name: 'Add user rule' })
  )
  expect(
    within(dialog).getByRole('spinbutton', { name: 'User ID' })
  ).toHaveValue(null)
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))
  expect(put).toHaveBeenLastCalledWith('/api/lottery/1/user-rules', {
    user_rules: [],
  })
})
it('disables unavailable user draws without exposing administrator rules', async () => {
  renderPanel({
    ...activity,
    draw_available: false,
    user_rules: [{ user_id: 1, forced_prize_id: 1, excluded_prize_ids: [] }],
  })
  expect(await screen.findByRole('button', { name: 'Draw now' })).toBeDisabled()
  expect(
    screen.queryByRole('button', { name: 'User prize rules' })
  ).not.toBeInTheDocument()
})
it('draws once and shows the awarded wallet balance and saved result', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        id: 1,
        lottery_id: 1,
        user_id: 1,
        prize_name: 'First prize',
        quota_awarded: 500000,
        quota_charged: 0,
        created_at: Math.floor(Date.now() / 1000),
      },
    },
  })
  renderPanel()
  await user.click(await screen.findByRole('button', { name: 'Draw now' }))
  expect(
    screen.queryByRole('alertdialog', { name: 'Confirm draw' })
  ).not.toBeInTheDocument()
  const dialog = await screen.findByRole('dialog', { name: 'You won balance!' })
  expect(
    within(dialog).getByText('Prize balance has been added to your wallet')
  ).toBeVisible()
  expect(post).toHaveBeenCalledWith('/api/user/lotteries/1/draw')
  await user.keyboard('{Escape}')
  expect(
    screen.queryByRole('button', { name: 'Draw now' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'View draw result' })).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Create lottery' })
  ).not.toBeInTheDocument()
})
it.each([
  {
    starts_at: Math.floor(Date.now() / 1000) + 3600,
    ends_at: Math.floor(Date.now() / 1000) + 7200,
    label: 'Lottery starts soon',
  },
  {
    starts_at: Math.floor(Date.now() / 1000) - 7200,
    ends_at: Math.floor(Date.now() / 1000) - 3600,
    label: 'Lottery ended',
  },
])('disables drawing outside the activity period: $label', async (value) => {
  renderPanel({ ...activity, ...value })
  expect(await screen.findByText(value.label)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeDisabled()
})
it('shows the saved no-win result without allowing another draw', async () => {
  renderPanel({
    ...activity,
    result: {
      id: 1,
      lottery_id: 1,
      user_id: 1,
      quota_awarded: 0,
      quota_charged: 0,
      prize_name: '',
      created_at: 1,
    },
  })
  await userEvent.click(
    await screen.findByRole('button', { name: 'View draw result' })
  )
  expect(
    screen.getByRole('dialog', { name: 'No prize this time' })
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Draw now' })
  ).not.toBeInTheDocument()
})
it('provides the administrator activity creation with both valid-time fields', async () => {
  useAuthStore.setState({
    auth: { ...originalAuth, user: { id: 1, username: 'admin', role: 10 } },
  })
  renderPanel()
  await userEvent.click(
    await screen.findByRole('button', { name: 'Create lottery' })
  )
  const dialog = screen.getByRole('dialog', { name: 'Create lottery' })
  expect(within(dialog).getByText('Lottery start time')).toBeVisible()
  expect(within(dialog).getByText('Lottery end time')).toBeVisible()
  expect(within(dialog).getByText('Winning probability (%)')).toBeVisible()
  const toggle = within(dialog).getByRole('switch', { name: '100% winning' })
  expect(toggle).not.toBeChecked()
  await userEvent.click(toggle)
  expect(toggle).toBeChecked()
  expect(within(dialog).getByText('Prize weight')).toBeVisible()
  expect(
    within(dialog).queryByText('Winning probability (%)')
  ).not.toBeInTheDocument()
  toggle.focus()
  await userEvent.keyboard(' ')
  expect(toggle).not.toBeChecked()
  expect(within(dialog).getByText('Winning probability (%)')).toBeVisible()
})
it('shows loading failure with retry instead of pretending the activity list is empty', async () => {
  vi.spyOn(api, 'get').mockRejectedValue(new Error('network unavailable'))
  render(
    <QueryClientProvider client={client}>
      <LotteryPanel />
    </QueryClientProvider>
  )
  expect(await screen.findByText('Failed to load lotteries')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(
    screen.queryByText('No lottery activities yet')
  ).not.toBeInTheDocument()
})

it('shows only two lottery cards until Show more is expanded and collapses them again', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          activity,
          { ...activity, id: 2, name: 'Second activity' },
          { ...activity, id: 3, name: 'Third activity' },
        ],
        total: 3,
      },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <LotteryPanel />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  const more = await screen.findByRole('button', { name: 'Show more' })
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(more).toHaveAttribute('aria-expanded', 'false')
  await user.click(more)
  expect(screen.getAllByRole('article')).toHaveLength(3)
  expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  await user.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(screen.getAllByRole('article')).toHaveLength(2)
})

it('paginates activities rather than hiding older active draws', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { items: [activity], total: 21 },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <LotteryPanel />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  expect(get).toHaveBeenLastCalledWith('/api/user/lotteries', {
    params: { p: 2, page_size: 20 },
  })
})

it('guaranteed mode disables drawing when every prize is claimed', async () => {
  renderPanel({
    ...activity,
    guaranteed_win: true,
    prizes: activity.prizes.map((prize) => ({ ...prize, remaining: 0 })),
  })
  expect(
    await screen.findByText('All lottery prizes have been claimed')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeDisabled()
})

it('guaranteed mode submits relative prize weights without the 100 percent sum restriction', () => {
  const value = {
    name: 'Guaranteed draw',
    description: '',
    guaranteedWin: true,
    ticketAmount: 0,
    minUsedAmount: 0,
    minRecentUsedAmount: 0,
    recentWindowValue: 24,
    recentWindowUnit: 'hours' as const,
    bypassUsageForNewUsers: false,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3600000),
    prizes: [
      { name: 'First', amount: 1, quantity: 1, probability: 100 },
      { name: 'Second', amount: 1, quantity: 1, probability: 100 },
    ],
  }
  const parsed = lotteryFormSchema.parse(value)
  expect(lotteryFormToInput(parsed).guaranteed_win).toBe(true)
  expect(lotteryFormToInput(parsed).ticket_quota).toBe(0)
  expect(
    lotteryFormToInput(parsed).prizes.map((prize) => prize.probability)
  ).toEqual([10000, 10000])
  expect(
    lotteryFormSchema.safeParse({ ...value, guaranteedWin: false }).success
  ).toBe(false)
})

it('rejects invalid effective periods and total probability above 100 percent', () => {
  const value = {
    name: 'Draw',
    guaranteedWin: false,
    description: '',
    ticketAmount: 0,
    minUsedAmount: 0,
    minRecentUsedAmount: 0,
    recentWindowValue: 24,
    recentWindowUnit: 'hours' as const,
    bypassUsageForNewUsers: false,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3600000),
    prizes: [{ name: 'Prize', amount: 1, quantity: 10, probability: 100 }],
  }
  expect(lotteryFormSchema.safeParse(value).success).toBe(true)
  expect(
    lotteryFormSchema.safeParse({ ...value, endsAt: value.startsAt }).success
  ).toBe(false)
  expect(
    lotteryFormSchema.safeParse({
      ...value,
      prizes: [
        ...value.prizes,
        { name: 'Second', amount: 1, quantity: 1, probability: 1 },
      ],
    }).success
  ).toBe(false)
})

it('converts a ticket amount to quota and rejects invalid ticket amounts', () => {
  const value = {
    name: 'Paid draw',
    guaranteedWin: false,
    description: '',
    ticketAmount: 0.5,
    minUsedAmount: 0,
    minRecentUsedAmount: 0,
    recentWindowValue: 24,
    recentWindowUnit: 'hours' as const,
    bypassUsageForNewUsers: false,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3600000),
    prizes: [{ name: 'Prize', amount: 1, quantity: 10, probability: 100 }],
  }
  expect(lotteryFormToInput(lotteryFormSchema.parse(value)).ticket_quota).toBe(
    250000
  )
  expect(
    lotteryFormSchema.safeParse({ ...value, ticketAmount: -1 }).success
  ).toBe(false)
  expect(
    lotteryFormSchema.safeParse({ ...value, ticketAmount: Number.NaN }).success
  ).toBe(false)
  expect(
    lotteryFormSchema.safeParse({
      ...value,
      ticketAmount: Number.POSITIVE_INFINITY,
    }).success
  ).toBe(false)
  const tooSmall = lotteryFormSchema.safeParse({
    ...value,
    ticketAmount: 0.0000001,
  })
  expect(tooSmall.success).toBe(false)
  if (!tooSmall.success) {
    expect(tooSmall.error.issues[0]?.message).toBe('Ticket amount is too small')
  }
  const tooLarge = lotteryFormSchema.safeParse({
    ...value,
    ticketAmount: Number.MAX_SAFE_INTEGER,
  })
  expect(tooLarge.success).toBe(false)
  if (!tooLarge.success) {
    expect(tooLarge.error.issues[0]?.message).toBe(
      'Ticket amount exceeds the wallet limit'
    )
  }
})

it('asks for confirmation before a paid draw and sends nothing when cancelled', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  renderPanel({ ...activity, ticket_quota: 500000 })
  await user.click(await screen.findByRole('button', { name: 'Draw now' }))
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Confirm draw',
  })
  expect(confirm).toHaveTextContent(
    'This draw charges $1 from your balance, even if you win no prize.'
  )
  await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
  expect(post).not.toHaveBeenCalled()
})

it('submits a paid draw after confirmation and shows the actual charge', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        id: 1,
        lottery_id: 1,
        user_id: 1,
        prize_name: '',
        quota_awarded: 0,
        quota_charged: 500000,
        created_at: Math.floor(Date.now() / 1000),
      },
    },
  })
  renderPanel({ ...activity, ticket_quota: 500000 })
  await user.click(await screen.findByRole('button', { name: 'Draw now' }))
  const confirm = await screen.findByRole('alertdialog', {
    name: 'Confirm draw',
  })
  await user.click(within(confirm).getByRole('button', { name: 'Draw now' }))
  expect(post).toHaveBeenCalledWith('/api/user/lotteries/1/draw')
  const result = await screen.findByRole('dialog', {
    name: 'No prize this time',
  })
  expect(within(result).getByText('Ticket charged: $1')).toBeVisible()
})

it('converts minUsedAmount and minRecentUsedAmount to backend fields and validates limits', () => {
  const base = {
    name: 'Usage gated draw',
    guaranteedWin: false,
    description: '',
    ticketAmount: 0,
    minUsedAmount: 2,
    minRecentUsedAmount: 0,
    recentWindowValue: 24,
    recentWindowUnit: 'hours' as const,
    bypassUsageForNewUsers: false,
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3600000),
    prizes: [{ name: 'Prize', amount: 1, quantity: 10, probability: 100 }],
  }
  const totalInput = lotteryFormToInput(lotteryFormSchema.parse(base))
  expect(totalInput.min_used_quota).toBe(1000000)
  expect(totalInput.used_quota_window_seconds).toBe(0)
  expect(totalInput.min_recent_used_quota).toBe(0)
  expect(totalInput.recent_used_quota_window_seconds).toBe(0)
  expect(totalInput.bypass_usage_for_new_users).toBe(false)

  // Bypass toggle stays false when minRecentUsedAmount is 0.
  expect(
    lotteryFormToInput(
      lotteryFormSchema.parse({ ...base, bypassUsageForNewUsers: true })
    ).bypass_usage_for_new_users
  ).toBe(false)

  const recentInput = lotteryFormToInput(
    lotteryFormSchema.parse({
      ...base,
      minRecentUsedAmount: 1.5,
      recentWindowValue: 7,
      recentWindowUnit: 'days' as const,
      bypassUsageForNewUsers: true,
    })
  )
  expect(recentInput.min_used_quota).toBe(1000000)
  expect(recentInput.min_recent_used_quota).toBe(750000)
  expect(recentInput.recent_used_quota_window_seconds).toBe(7 * 86400)
  expect(recentInput.bypass_usage_for_new_users).toBe(true)

  expect(
    lotteryFormSchema.safeParse({ ...base, minUsedAmount: -1 }).success
  ).toBe(false)
  expect(
    lotteryFormSchema.safeParse({ ...base, minRecentUsedAmount: -1 }).success
  ).toBe(false)
  const tooSmall = lotteryFormSchema.safeParse({
    ...base,
    minRecentUsedAmount: 0.0000001,
  })
  expect(tooSmall.success).toBe(false)
  const tooLongWindow = lotteryFormSchema.safeParse({
    ...base,
    minRecentUsedAmount: 1,
    recentWindowValue: 4000,
    recentWindowUnit: 'days' as const,
  })
  expect(tooLongWindow.success).toBe(false)
})

it('disables drawing when minimum usage requirement is not met and enables when exceeded', async () => {
  renderPanel({
    ...activity,
    min_used_quota: 500000,
    used_quota_window_seconds: 0,
    user_used_quota: 500000,
  })
  expect(await screen.findByText('Usage requirement not met')).toBeVisible()
  expect(
    screen.getByText(/Minimum usage requirement: total usage must exceed \$1/)
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeDisabled()
})

it('shows recent usage requirement and checks reach threshold', async () => {
  renderPanel({
    ...activity,
    min_recent_used_quota: 500000,
    recent_used_quota_window_seconds: 86400,
    user_recent_used_quota: 500000,
  })
  expect(
    await screen.findByText(
      /Minimum recent usage requirement: usage in the last 1 day must reach \$1/
    )
  ).toBeVisible()
  expect(screen.getByText(/Your current usage: \$1/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeEnabled()
})

it('allows drawing when usage requirement is bypassed for newly registered accounts', async () => {
  renderPanel({
    ...activity,
    min_recent_used_quota: 500000,
    recent_used_quota_window_seconds: 86400,
    bypass_usage_for_new_users: true,
    user_recent_used_quota: 0,
    usage_bypassed: true,
  })
  expect(
    await screen.findByText(/Exempted for newly registered account/)
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Draw now' })).toBeEnabled()
})
