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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { UpstreamQuotaSnapshot } from '@/features/dashboard/types'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { OverviewDashboard } from '../overview-dashboard'
import { UpstreamQuotaPanel } from '../upstream-quota-panel'

let client: QueryClient

// jsdom does not implement Web Animations; Base UI's ScrollArea viewport
// queries finite animations after mount.
if (typeof Element.prototype.getAnimations !== 'function') {
  Element.prototype.getAnimations = () => []
}

function makeSnapshot(
  overrides: Partial<UpstreamQuotaSnapshot> = {}
): UpstreamQuotaSnapshot {
  return {
    enabled: true,
    updated_at: 1762000000,
    stale: false,
    providers: [
      {
        provider: 'codex',
        label: 'Codex',
        account_count: 2,
        queried_count: 2,
        failed_count: 0,
        unsupported: false,
        stale: false,
        windows: [
          {
            key: 'primary',
            label: '5h window · Primary',
            account_count: 2,
            available_count: 2,
            remaining_min: 40,
            remaining_max: 80,
            remaining_average: 55,
            reset_at: 1762003600,
          },
          {
            key: 'weekly',
            label: '7d window',
            account_count: 2,
            available_count: 1,
            remaining_min: 15,
            remaining_max: 15,
          },
        ],
      },
    ],
    ...overrides,
  }
}

function ok(payload: unknown) {
  return { data: { success: true, data: payload } }
}

beforeEach(() => {
  window.localStorage.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})

function renderPanel() {
  return render(
    <QueryClientProvider client={client}>
      <UpstreamQuotaPanel />
    </QueryClientProvider>
  )
}

describe('upstream quota panel', () => {
  it('shows one average bar per window rather than min-max ranges', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(makeSnapshot()))
    renderPanel()

    expect(
      await screen.findByRole('heading', { name: 'GPT' })
    ).toBeInTheDocument()
    expect(screen.getByText('55% average remaining')).toBeInTheDocument()
    expect(screen.getByText('15% average remaining')).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', {
        name: 'GPT · 5h window · Primary · Average remaining quota',
      })
    ).toHaveAttribute('aria-valuenow', '55')
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    expect(screen.queryByText('40–80% remaining')).not.toBeInTheDocument()
    expect(screen.getByText('2/2 accounts with quota')).toBeInTheDocument()
    expect(screen.getByText('1/2 accounts with quota')).toBeInTheDocument()
    expect(screen.getByText(/Resets /)).toBeInTheDocument()
    expect(screen.getByText('Reset time unavailable')).toBeInTheDocument()
    expect(screen.getByText(/Updated /)).toBeInTheDocument()
    expect(
      screen.getByText(
        'Average remaining percentages use account samples with quota data, not a combined balance'
      )
    ).toBeInTheDocument()
  })

  it('does not invent an average from min-max values in an older snapshot', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers[0].windows = [
      {
        key: 'old',
        label: '5-hour limit',
        account_count: 3,
        available_count: 3,
        remaining_min: 20,
        remaining_max: 80,
      },
    ]
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()
    expect(
      await screen.findByText('No quota data available')
    ).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText('50% average remaining')).not.toBeInTheDocument()
  })

  it('averages all shown accounts across plans for one model window without mixing daily and weekly windows', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers[0].windows = [
      {
        key: 'plus:18000',
        label: '5-hour limit · plus',
        model_type: 'codex',
        window_seconds: 18000,
        account_count: 2,
        available_count: 2,
        remaining_min: 20,
        remaining_max: 20,
        remaining_average: 20,
      },
      {
        key: 'pro:18000',
        label: '5-hour limit · pro',
        model_type: 'codex',
        window_seconds: 18000,
        account_count: 1,
        available_count: 1,
        remaining_min: 80,
        remaining_max: 80,
        remaining_average: 80,
      },
      {
        key: 'pro:604800',
        label: 'Weekly limit · pro',
        model_type: 'codex',
        window_seconds: 604800,
        account_count: 1,
        available_count: 1,
        remaining_min: 90,
        remaining_max: 90,
        remaining_average: 90,
      },
    ]
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()
    expect(await screen.findByText('40% average remaining')).toBeInTheDocument()
    expect(screen.getByText('90% average remaining')).toBeInTheDocument()
    expect(screen.getAllByRole('progressbar')).toHaveLength(2)
    expect(screen.getByText('3/3 accounts with quota')).toBeInTheDocument()
    expect(snapshot.providers[0].windows).toHaveLength(3)
    expect(snapshot.providers[0].windows[0].remaining_average).toBe(20)
  })

  it('shows each model pool instead of the CPA source and applies saved custom names', async () => {
    const snapshot = makeSnapshot({ display_names: { gemini: '我的 Gemini' } })
    snapshot.providers = [
      {
        ...snapshot.providers[0],
        provider: 'antigravity',
        label: 'Antigravity',
        windows: [
          {
            ...snapshot.providers[0].windows[0],
            key: 'gemini:18000',
            label: 'Gemini · 5-hour limit',
            model_type: 'gemini',
          },
          {
            ...snapshot.providers[0].windows[1],
            key: 'Claude / GPT:604800',
            label: 'Claude / GPT · Weekly limit',
            model_type: 'claude-gpt',
          },
        ],
      },
    ]
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()
    expect(
      await screen.findByRole('heading', { name: '我的 Gemini' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'Claude / GPT' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Antigravity')).not.toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: /我的 Gemini.*Average/ })
    ).toHaveAttribute('aria-valuenow', '55')
    expect(screen.getByText('55% average remaining')).toBeInTheDocument()
    expect(screen.getByText('15% average remaining')).toBeInTheDocument()
  })

  it('shows a zero remaining quota instead of hiding the window', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers[0].windows = [
      {
        key: 'primary',
        label: '5h window',
        account_count: 3,
        available_count: 0,
        remaining_min: 0,
        remaining_max: 0,
      },
    ]
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()

    expect(await screen.findByText('0% average remaining')).toBeInTheDocument()
    expect(screen.getByText('0/3 accounts with quota')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '0'
    )
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      '0%'
    )
  })

  it('explains that quota is unsupported for a provider and keeps other providers listed', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers.push({
      provider: 'xai',
      label: 'xAI',
      account_count: 1,
      queried_count: 1,
      failed_count: 0,
      unsupported: true,
      stale: false,
      windows: [],
    })
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()

    expect(
      await screen.findByText('Quota query is not supported for this upstream')
    ).toBeInTheDocument()
    expect(screen.getByText('GPT')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Grok' })).toBeInTheDocument()
    expect(screen.queryByText('Codex')).not.toBeInTheDocument()
    expect(screen.queryByText('xAI')).not.toBeInTheDocument()
    expect(screen.getByText('15% average remaining')).toBeInTheDocument()
  })

  it('shows an empty state when no upstream accounts are connected', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      ok(makeSnapshot({ providers: [], updated_at: 0 }))
    )
    renderPanel()

    expect(
      await screen.findByText('No active upstream accounts')
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Upstream quota will appear after accounts are connected'
      )
    ).toBeInTheDocument()
  })

  it('explains an empty display selection without claiming there are no accounts', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      ok(
        makeSnapshot({
          providers: [],
          filtered: true,
          error: 'partial failure',
        })
      )
    )
    renderPanel()

    expect(
      await screen.findByText('No upstream quota selected')
    ).toBeInTheDocument()
    expect(
      screen.getByText('Select providers and model types in content settings')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('No active upstream accounts')
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('shows a refresh error rather than treating a failed request as an empty selection', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce(
        ok(makeSnapshot({ providers: [], filtered: true }))
      )
      .mockRejectedValueOnce(new Error('refresh failed'))
    renderPanel()
    expect(
      await screen.findByText('No upstream quota selected')
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Refresh upstream quota' })
    )
    expect(
      await screen.findByText('Upstream quota is temporarily unavailable')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('No upstream quota selected')
    ).not.toBeInTheDocument()
  })

  it('renders a fully available long-label quota without horizontal overflow', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers[0].windows = [
      {
        key: 'long-label',
        label: 'Long model pool name '.repeat(10),
        account_count: 1,
        available_count: 1,
        remaining_min: 100,
        remaining_max: 100,
      },
    ]
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()

    expect(await screen.findByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '100'
    )
    const label = screen.getByText(
      snapshot.providers[0].windows[0].label.trim()
    )
    expect(label).toHaveClass('min-w-0', 'break-words')
    expect(screen.getByText('100% average remaining')).toBeInTheDocument()
  })

  it('shows an error state with retry when the quota request fails and recovers after retry', async () => {
    const user = userEvent.setup()
    const getMock = vi
      .spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('upstream unavailable'))
      .mockResolvedValueOnce(ok(makeSnapshot()))
    renderPanel()

    expect(
      await screen.findByText('Upstream quota is temporarily unavailable')
    ).toBeInTheDocument()
    expect(getMock).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('55% average remaining')).toBeInTheDocument()
    expect(getMock).toHaveBeenCalledTimes(2)
  })

  it('keeps previous data and shows the stale banner when a manual refetch fails', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce(ok(makeSnapshot()))
      .mockRejectedValueOnce(new Error('refresh failed'))
    renderPanel()
    expect(await screen.findByText('55% average remaining')).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', { name: 'Refresh upstream quota' })
    )
    expect(
      await screen.findByText(
        'Quota refresh failed. Previous results may be out of date.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('55% average remaining')).toBeInTheDocument()
    expect(
      screen.queryByText('Upstream quota is temporarily unavailable')
    ).not.toBeInTheDocument()
  })

  it('shows the stale banner when the snapshot itself is marked stale', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(
      ok(makeSnapshot({ stale: true, error: 'partial failure' }))
    )
    renderPanel()

    expect(
      await screen.findByText(
        'Quota refresh failed. Previous results may be out of date.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('55% average remaining')).toBeInTheDocument()
  })

  it('reports accounts that could not be checked for a provider', async () => {
    const snapshot = makeSnapshot()
    snapshot.providers[0].failed_count = 1
    snapshot.providers[0].queried_count = 1
    vi.spyOn(api, 'get').mockResolvedValue(ok(snapshot))
    renderPanel()

    expect(
      await screen.findByText('1 accounts could not be checked')
    ).toBeInTheDocument()
  })
})

describe('overview upstream quota visibility', () => {
  async function renderOverview(options: {
    upstreamQuotaEnabled: boolean
    upstreamPayload?: UpstreamQuotaSnapshot
    uptimeEnabled?: boolean
    hideContent?: boolean
    role?: number
    setupComplete?: boolean
  }) {
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      switch (url) {
        case '/api/status':
          return ok({
            api_info_enabled: false,
            announcements_enabled: false,
            faq_enabled: false,
            uptime_kuma_enabled: options.uptimeEnabled ?? false,
            upstream_quota_enabled: options.upstreamQuotaEnabled,
            setup_guide_enabled: !options.hideContent,
            performance_health_enabled: !options.hideContent,
          })
        case '/api/upstream/quota':
          return ok(options.upstreamPayload ?? makeSnapshot())
        case '/api/uptime/status':
          return ok([
            {
              categoryName: 'Core',
              monitors: [{ name: 'API', uptime: 100, status: 1 }],
            },
          ])
        case '/api/token/?p=1&size=10':
          return ok({
            items:
              options.setupComplete === false
                ? []
                : [{ id: 1, name: 'App key', key: 'masked', status: 1 }],
          })
        case '/api/user/models':
          return ok(['gpt-4o-mini'])
        case '/api/data/self':
          return ok([])
        default:
          throw new Error(`Unexpected dashboard request: ${url}`)
      }
    })
    useAuthStore.getState().auth.setUser({
      id: 1,
      username: 'dashboard-user',
      role: options.role ?? 1,
      quota: 1000000,
      used_quota: 1000,
      request_count: 1,
    })
    const router = createRouter({
      routeTree: createRootRoute({ component: OverviewDashboard }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()
    return render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
  }

  it('renders the upstream quota panel alongside the uptime panel when both are enabled', async () => {
    await renderOverview({
      upstreamQuotaEnabled: true,
      uptimeEnabled: true,
    })

    expect(await screen.findByText('Upstream quota')).toBeInTheDocument()
    expect(await screen.findByText('Uptime')).toBeInTheDocument()
    expect(await screen.findByText('55% average remaining')).toBeInTheDocument()
  })

  it('shows only enabled content when settings change while the overview remains mounted', async () => {
    await renderOverview({ upstreamQuotaEnabled: true, uptimeEnabled: true })
    expect(await screen.findByText('55% average remaining')).toBeInTheDocument()
    expect(await screen.findByText('Uptime')).toBeInTheDocument()

    await act(async () => {
      client.setQueryData(['status'], {
        api_info_enabled: false,
        announcements_enabled: false,
        faq_enabled: false,
        uptime_kuma_enabled: false,
        upstream_quota_enabled: false,
        setup_guide_enabled: false,
        performance_health_enabled: false,
      })
    })
    await waitFor(() =>
      expect(screen.queryByText('Uptime')).not.toBeInTheDocument()
    )
    expect(screen.queryByText('Upstream quota')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
  })

  it('hides all disabled panels and setup controls for an administrator without fetching their data', async () => {
    await renderOverview({
      upstreamQuotaEnabled: false,
      hideContent: true,
      role: 100,
      setupComplete: false,
    })

    await waitFor(() =>
      expect(
        client.getQueryData<{ setup_guide_enabled: boolean }>(['status'])
          ?.setup_guide_enabled
      ).toBe(false)
    )
    expect(screen.queryByText('Performance health')).not.toBeInTheDocument()
    expect(screen.queryByText('FAQ')).not.toBeInTheDocument()
    expect(screen.queryByText('API Addresses')).not.toBeInTheDocument()
    expect(screen.queryByText('Announcements')).not.toBeInTheDocument()
    expect(screen.queryByText('Uptime')).not.toBeInTheDocument()
    expect(screen.queryByText('Upstream quota')).not.toBeInTheDocument()
    expect(screen.queryByText('Setup guide')).not.toBeInTheDocument()
    expect(screen.queryByText('Get started')).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/perf-metrics/summary'),
      expect.anything()
    )
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/upstream/quota',
      expect.anything()
    )
  })

  it('hides the setup guide toggle and skips setup queries when disabled globally', async () => {
    await renderOverview({ upstreamQuotaEnabled: false, hideContent: true })

    await waitFor(() =>
      expect(
        client.getQueryData<{ setup_guide_enabled: boolean }>(['status'])
          ?.setup_guide_enabled
      ).toBe(false)
    )
    expect(api.get).not.toHaveBeenCalledWith('/api/token/?p=1&size=10')
    expect(api.get).not.toHaveBeenCalledWith('/api/user/models')
    expect(
      screen.queryByRole('button', { name: 'Setup guide' })
    ).not.toBeInTheDocument()
  })

  it('hides the upstream quota panel when the feature is disabled', async () => {
    await renderOverview({ upstreamQuotaEnabled: false })

    await waitFor(() =>
      expect(screen.getByText('Overview')).toBeInTheDocument()
    )
    await waitFor(() =>
      expect(
        client.getQueryData<{ upstream_quota_enabled: boolean }>(['status'])
          ?.upstream_quota_enabled
      ).toBe(false)
    )
    expect(api.get).not.toHaveBeenCalledWith(
      '/api/upstream/quota',
      expect.anything()
    )
    expect(screen.queryByText('Upstream quota')).not.toBeInTheDocument()
  })
})
