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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { OverviewSection } from '../overview-section'

const defaults = {
  'console_setting.faq_enabled': true,
  'console_setting.api_info_enabled': true,
  'console_setting.announcements_enabled': true,
  'console_setting.uptime_kuma_enabled': false,
  'console_setting.setup_guide_enabled': true,
  'console_setting.performance_health_enabled': true,
  'console_setting.upstream_quota_enabled': true,
  'console_setting.upstream_quota_providers': '["*"]',
  'console_setting.upstream_quota_model_types': '["*"]',
}

let client: QueryClient

function Fixture() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setActions} />
      <SettingsPageProvider actionsContainer={actions}>
        <OverviewSection defaults={defaults} />
      </SettingsPageProvider>
    </>
  )
}

function savedBodies() {
  return vi.mocked(api.put).mock.calls.map(([, body]) => body)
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
})

describe('overview display settings', () => {
  it('saves a panel visibility switch without touching other keys', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )

    await user.click(
      await screen.findByRole('switch', { name: 'Show FAQ panel' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(savedBodies()).toEqual([
      { key: 'console_setting.faq_enabled', value: false },
    ])
  })

  it('reverts the switch locally when saving fails', async () => {
    const user = userEvent.setup()
    vi.mocked(api.put).mockRejectedValueOnce(new Error('network down'))
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )

    const faqSwitch = await screen.findByRole('switch', {
      name: 'Show FAQ panel',
    })
    await user.click(faqSwitch)
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(faqSwitch).toBeChecked()
  })

  it('saves an explicit empty provider selection as an empty array', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )

    const toggle = await screen.findByRole('switch', {
      name: 'Show all providers',
    })
    // ["*"] -> [] : hide every provider, the explicit empty selection saves.
    await user.click(toggle)

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(savedBodies()).toEqual([
      {
        key: 'console_setting.upstream_quota_providers',
        value: JSON.stringify([]),
      },
    ])
  })

  it('saves the model type all-toggle back to ["*"] after being off', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <OverviewSection
          defaults={{
            ...defaults,
            'console_setting.upstream_quota_model_types':
              '["claude-gpt","gemini"]',
          }}
        />
      </QueryClientProvider>
    )

    await user.click(
      await screen.findByRole('switch', { name: 'Show all model types' })
    )

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(savedBodies()).toEqual([
      {
        key: 'console_setting.upstream_quota_model_types',
        value: JSON.stringify(['*']),
      },
    ])
  })

  it('allows choosing a provider after disabling all and keeps it selected after saving', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )
    const input = screen.getByRole('combobox', {
      name: 'Displayed quota providers',
    })
    expect(input).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: 'Show all providers' }))
    await waitFor(() => expect(input).not.toBeDisabled())
    await user.click(input)
    await user.click(
      await screen.findByRole('option', { name: 'Gemini / Claude' })
    )
    await waitFor(() =>
      expect(savedBodies()).toContainEqual({
        key: 'console_setting.upstream_quota_providers',
        value: '["antigravity"]',
      })
    )
    await user.keyboard('{Escape}')
    expect(
      screen.getByRole('switch', { name: 'Show all providers' })
    ).not.toBeChecked()
  })

  it('restores the all selection if saving the filter fails', async () => {
    const user = userEvent.setup()
    vi.mocked(api.put).mockRejectedValueOnce(new Error('filter rejected'))
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('switch', { name: 'Show all providers' }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Show all providers' })
      ).toBeChecked()
    )
    expect(
      screen.getByRole('combobox', { name: 'Displayed quota providers' })
    ).toBeDisabled()
  })

  it('synchronizes visibility and selections when refreshed settings change', () => {
    const view = render(
      <QueryClientProvider client={client}>
        <OverviewSection defaults={defaults} />
      </QueryClientProvider>
    )
    view.rerender(
      <QueryClientProvider client={client}>
        <OverviewSection
          defaults={{
            ...defaults,
            'console_setting.faq_enabled': false,
            'console_setting.upstream_quota_providers': '[]',
          }}
        />
      </QueryClientProvider>
    )
    expect(
      screen.getByRole('switch', { name: 'Show FAQ panel' })
    ).not.toBeChecked()
    expect(
      screen.getByRole('switch', { name: 'Show all providers' })
    ).not.toBeChecked()
    expect(
      screen.getByRole('combobox', { name: 'Displayed quota providers' })
    ).not.toBeDisabled()
  })

  it('invalidates only relevant caches after a display switch and filter save', async () => {
    const user = userEvent.setup()
    client.setQueryData(['status'], { faq_enabled: true })
    client.setQueryData(['dashboard', 'upstream-quota'], { providers: [] })
    window.localStorage.setItem('status', JSON.stringify({ faq_enabled: true }))
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('switch', { name: 'Show FAQ panel' }))
    await waitFor(() =>
      expect(client.getQueryState(['status'])?.isInvalidated).toBe(true)
    )
    expect(window.localStorage.getItem('status')).toBeNull()
    expect(
      client.getQueryState(['dashboard', 'upstream-quota'])?.isInvalidated
    ).toBe(false)
    await user.click(
      screen.getByRole('switch', { name: 'Show all model types' })
    )
    await waitFor(() =>
      expect(
        client.getQueryState(['dashboard', 'upstream-quota'])?.isInvalidated
      ).toBe(true)
    )
  })

  it('disables switches while saving instead of allowing conflicting writes', async () => {
    const user = userEvent.setup()
    let resolveSave!: (value: { data: { success: boolean } }) => void
    vi.mocked(api.put).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('switch', { name: 'Show FAQ panel' }))
    expect(
      screen.getByRole('switch', { name: 'Show upstream quota panel' })
    ).toHaveAttribute('aria-disabled', 'true')
    await act(async () => resolveSave({ data: { success: true } }))
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: 'Show upstream quota panel' })
      ).not.toHaveAttribute('aria-disabled', 'true')
    )
  })

  it('keeps the existing content panel switches rendered alongside the new ones', async () => {
    render(
      <QueryClientProvider client={client}>
        <Fixture />
      </QueryClientProvider>
    )

    for (const label of [
      'Show FAQ panel',
      'Show API info panel',
      'Show announcements panel',
      'Show Uptime Kuma panel',
      'Show setup guide panel',
      'Show performance health panel',
      'Show upstream quota panel',
    ]) {
      expect(await screen.findByRole('switch', { name: label })).toBeVisible()
    }
    // Legacy settings must not be saved by merely rendering the section.
    expect(api.put).not.toHaveBeenCalled()
  })
})
