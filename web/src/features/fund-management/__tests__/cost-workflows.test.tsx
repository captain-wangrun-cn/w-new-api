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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { FundCostImportDialog } from '../components/fund-cost-import-dialog'
import { FundCostSyncSection } from '../components/fund-cost-sync-section'
import { FundModelCostEditor } from '../components/fund-model-cost-editor'
import { FundModelCostTable } from '../components/fund-model-cost-table'
import { FundUpstreamConversionDialog } from '../components/fund-upstream-conversion-dialog'

const mocks = vi.hoisted(() => ({
  fetchFundUpstreamRatios: vi.fn(),
  deriveModelCosts: vi.fn(),
  previewModelCosts: vi.fn(),
  getModelCosts: vi.fn(),
  createModelCost: vi.fn(),
  getFundConfig: vi.fn(),
  updateModelCost: vi.fn(),
  deleteModelCost: vi.fn(),
  deleteModelCosts: vi.fn(),
  updateFundConfig: vi.fn(),
  getUserModels: vi.fn(),
  apiGet: vi.fn(),
}))

vi.mock('../api', () => ({
  fetchFundUpstreamRatios: mocks.fetchFundUpstreamRatios,
  deriveModelCosts: mocks.deriveModelCosts,
  previewModelCosts: mocks.previewModelCosts,
  getModelCosts: mocks.getModelCosts,
  createModelCost: mocks.createModelCost,
  getFundConfig: mocks.getFundConfig,
  updateModelCost: mocks.updateModelCost,
  deleteModelCost: mocks.deleteModelCost,
  deleteModelCosts: mocks.deleteModelCosts,
  updateFundConfig: mocks.updateFundConfig,
}))

vi.mock('@/lib/api', () => ({
  api: { get: mocks.apiGet },
  getUserModels: mocks.getUserModels,
}))

function renderWithQueryClient(element: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return {
    ...render(
      <QueryClientProvider client={queryClient}>{element}</QueryClientProvider>
    ),
    queryClient,
  }
}

beforeEach(() => {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { ...state.auth.user, role: ROLE.SUPER_ADMIN } as NonNullable<
        typeof state.auth.user
      >,
    },
  }))
  vi.clearAllMocks()
  mocks.updateFundConfig.mockReset()
  mocks.deleteModelCosts.mockReset()
  mocks.apiGet.mockImplementation(async (path: string) => {
    if (path === '/api/fund/config') {
      return { data: { success: true, data: { custom_upstreams: [] } } }
    }
    if (path === '/api/ratio_sync/channels') {
      return {
        data: {
          success: true,
          data: [
            {
              id: 7,
              name: 'New API node',
              base_url: 'https://gateway.example',
            },
          ],
        },
      }
    }
    throw new Error(`Unexpected request: ${path}`)
  })
  mocks.fetchFundUpstreamRatios.mockResolvedValue({
    success: true,
    data: { test_results: [{ name: 'New API node', status: 'success' }] },
  })
  mocks.deriveModelCosts.mockResolvedValue({
    success: true,
    data: { updated: 0, kept_manual: 0 },
  })
  mocks.getUserModels.mockResolvedValue({
    success: true,
    data: ['gpt-4o', 'claude-sonnet'],
  })
  mocks.getModelCosts.mockResolvedValue({ success: true, data: [] })
  mocks.getFundConfig.mockResolvedValue({
    success: true,
    data: { upstream_model_mappings: {} },
  })
  mocks.createModelCost.mockResolvedValue({ success: true, data: {} })
  mocks.updateModelCost.mockResolvedValue({ success: true })
  mocks.deleteModelCost.mockResolvedValue({ success: true })
})

describe('fund cost maintenance workflows', () => {
  it('does not fetch private costs for an administrator who is not root', () => {
    useAuthStore.setState((state) => ({
      auth: {
        ...state.auth,
        user: { ...state.auth.user, role: ROLE.ADMIN } as NonNullable<
          typeof state.auth.user
        >,
      },
    }))
    renderWithQueryClient(<FundModelCostEditor modelName='private-cost' />)
    expect(
      screen.getByText('Model costs are managed by a super administrator.')
    ).toBeVisible()
    expect(mocks.getModelCosts).not.toHaveBeenCalled()
  })
  it('preserves an unsaved cost multiplier when upstream query data changes', async () => {
    const user = userEvent.setup()
    const { queryClient } = renderWithQueryClient(
      <FundModelCostEditor modelName='cost-model' />
    )
    const multiplier = await screen.findByRole('spinbutton', {
      name: 'Cost multiplier',
    })
    await user.clear(multiplier)
    await user.type(multiplier, '0.5')
    queryClient.setQueryData(
      ['fund-model-costs'],
      [
        {
          id: 1,
          model_name: 'cost-model',
          price_type: 'expression',
          billing_expr: 'tier("base", p * 9)',
          expr_unit_cost: 1,
          multiplier: 3,
        },
      ]
    )
    expect(multiplier).toHaveValue(0.5)
    await user.click(screen.getByRole('button', { name: 'Save model cost' }))
    await waitFor(() =>
      expect(mocks.updateModelCost).toHaveBeenCalledWith(
        1,
        expect.objectContaining({ multiplier: 0.5 })
      )
    )
  })
  it('saves scheduled cost synchronization without changing selling prices', async () => {
    mocks.updateFundConfig.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    renderWithQueryClient(<FundCostSyncSection />)
    await user.click(
      await screen.findByRole('checkbox', { name: 'New API node' })
    )
    await user.click(
      screen.getByRole('switch', { name: 'Scheduled cost synchronization' })
    )
    await user.click(
      screen.getByRole('button', { name: 'Save synchronization settings' })
    )
    await waitFor(() =>
      expect(mocks.updateFundConfig).toHaveBeenCalledWith({
        cost_sync: { enabled: true, interval_minutes: 60, channel_ids: [7] },
      })
    )
    expect(mocks.deriveModelCosts).not.toHaveBeenCalled()
  })
  it('edits a model cost expression independently of selling prices', async () => {
    useAuthStore.setState((state) => ({
      auth: {
        ...state.auth,
        user: { ...state.auth.user, role: ROLE.SUPER_ADMIN } as NonNullable<
          typeof state.auth.user
        >,
      },
    }))
    const user = userEvent.setup()
    mocks.createModelCost.mockResolvedValue({ success: true })
    renderWithQueryClient(<FundModelCostEditor modelName='cost-model' />)
    await user.click(
      await screen.findByRole('button', { name: 'Save model cost' })
    )
    await waitFor(() =>
      expect(mocks.createModelCost).toHaveBeenCalledWith(
        expect.objectContaining({
          model_name: 'cost-model',
          price_type: 'expression',
          expr_unit_cost: 1,
          multiplier: 1,
        })
      )
    )
  })
  it('keeps a tiny positive conversion visible instead of rounding it to zero', () => {
    renderWithQueryClient(
      <FundUpstreamConversionDialog
        name='tiny'
        config={{
          cost_mode: 'unit_price',
          cost_unit_price: 0,
          cost_ratio: 100,
          sale_unit_price: 6,
          upstream_conversions: {
            tiny: {
              target_currency: 'cny',
              rate: 0.000001,
              source_units_per_credit: 1,
            },
          },
        }}
        onClose={vi.fn()}
      />
    )
    expect(
      screen.getByText(
        'Effective conversion: 1 upstream pricing credit = 0.000001 CNY'
      )
    ).toBeVisible()
  })

  it('previews site-coin conversion using purchase price and rejects invalid input', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(
      <FundUpstreamConversionDialog
        name='coins'
        config={{
          cost_mode: 'unit_price',
          cost_unit_price: 0,
          cost_ratio: 100,
          sale_unit_price: 6,
          site_units_per_credit: 2,
          upstream_conversions: {
            coins: {
              target_currency: 'site_currency',
              rate: 0.5,
              source_units_per_credit: 10,
            },
          },
        }}
        onClose={vi.fn()}
      />
    )
    expect(
      screen.getByText(
        'Effective conversion: 1 upstream pricing credit = 15 CNY'
      )
    ).toBeVisible()
    const rate = screen.getByRole('spinbutton', {
      name: 'Target amount per upstream coin',
    })
    await user.clear(rate)
    await user.click(screen.getByRole('button', { name: 'Save conversion' }))
    expect(
      await screen.findByText(
        'Conversion values must be positive finite numbers.'
      )
    ).toBeVisible()
    expect(mocks.updateFundConfig).not.toHaveBeenCalled()
  })

  it('keeps selected models and the confirmation open when batch deletion fails', async () => {
    const user = userEvent.setup()
    mocks.getModelCosts.mockResolvedValue({
      success: true,
      data: [
        {
          id: 3,
          model_name: 'keep-model',
          price_type: 'call',
          input_cost: 0,
          output_cost: 0,
          cache_read_cost: 0,
          cache_write_cost: 0,
          call_cost: 1,
          source: 'manual',
          update_time: 1,
        },
      ],
    })
    mocks.deleteModelCosts.mockResolvedValue({
      success: false,
      message: 'Delete failed',
    })
    renderWithQueryClient(<FundModelCostTable />)
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'Select model cost: keep-model',
      })
    )
    await user.click(
      screen.getByRole('button', { name: 'Delete selected (1)' })
    )
    const dialog = screen.getByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(mocks.deleteModelCosts).toHaveBeenCalledWith([3])
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Delete' })
      ).toBeEnabled()
    )
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(
      screen.getByRole('checkbox', { name: 'Select model cost: keep-model' })
    ).toBeChecked()
  })
  it('saves per-upstream conversion settings without deriving costs', async () => {
    mocks.updateFundConfig.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    renderWithQueryClient(<FundCostSyncSection />)
    await user.click(
      await screen.findByRole('checkbox', { name: 'New API node' })
    )
    await user.click(
      screen.getByRole('button', { name: 'Conversion: New API node(7)' })
    )
    const rate = screen.getByRole('spinbutton', {
      name: 'Target amount per upstream coin',
    })
    await user.clear(rate)
    await user.type(rate, '0.5')
    const units = screen.getByRole('spinbutton', {
      name: 'Upstream coins per pricing credit',
    })
    await user.clear(units)
    await user.type(units, '10')
    await user.click(screen.getByRole('button', { name: 'Save conversion' }))
    await waitFor(() =>
      expect(mocks.updateFundConfig).toHaveBeenCalledWith({
        upstream_conversions: {
          'New API node(7)': {
            target_currency: 'cny',
            rate: 0.5,
            source_units_per_credit: 10,
          },
        },
      })
    )
    expect(mocks.deriveModelCosts).not.toHaveBeenCalled()
  })

  it('confirms a model-cost multi-selection before deleting only those models', async () => {
    mocks.getModelCosts.mockResolvedValue({
      success: true,
      data: [
        {
          id: 1,
          model_name: 'model-a',
          price_type: 'token',
          input_cost: 2,
          output_cost: 4,
          cache_read_cost: 0,
          cache_write_cost: 0,
          call_cost: 0,
          source: 'manual',
          update_time: 1,
        },
        {
          id: 2,
          model_name: 'model-b',
          price_type: 'token',
          input_cost: 2,
          output_cost: 4,
          cache_read_cost: 0,
          cache_write_cost: 0,
          call_cost: 0,
          source: 'manual',
          update_time: 1,
        },
      ],
    })
    mocks.deleteModelCosts.mockResolvedValue({
      success: true,
      data: { deleted: 2 },
    })
    const user = userEvent.setup()
    renderWithQueryClient(<FundModelCostTable />)
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select all model costs' })
    )
    await user.click(
      screen.getByRole('button', { name: 'Delete selected (2)' })
    )
    expect(mocks.deleteModelCosts).not.toHaveBeenCalled()
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    )
    await waitFor(() =>
      expect(mocks.deleteModelCosts).toHaveBeenCalledWith([1, 2])
    )
  })
  it('previews and imports a local alias with the same upstream snapshot and mapping', async () => {
    const user = userEvent.setup()
    const pricing = { model_price: { 'upstream-model': 2, 'other-model': 3 } }
    const upstreams = [{ name: 'New API node(7)', data: pricing }]
    const saved = { existing: 'prior-upstream' }
    const mapped = { ...saved, 'gpt-4o': 'upstream-model' }
    const other = {
      model_name: 'other-model',
      price_type: 'call',
      call_cost: 9,
    }
    mocks.getFundConfig.mockResolvedValue({
      success: true,
      data: { upstream_model_mappings: saved },
    })
    mocks.updateFundConfig.mockResolvedValue({ success: true })
    mocks.fetchFundUpstreamRatios.mockResolvedValue({
      success: true,
      data: { raw: { 'New API node(7)': pricing } },
    })
    mocks.previewModelCosts
      .mockResolvedValueOnce({
        success: true,
        data: [
          { model_name: 'upstream-model', price_type: 'call', call_cost: 6 },
          other,
        ],
      })
      .mockResolvedValueOnce({
        success: true,
        data: [
          { model_name: 'gpt-4o', price_type: 'call', call_cost: 6 },
          other,
        ],
      })
      .mockResolvedValue({
        success: true,
        data: [
          { model_name: 'gpt-4o', price_type: 'call', call_cost: 6 },
          other,
        ],
      })
    renderWithQueryClient(
      <FundCostImportDialog
        open
        channels={[
          { id: 7, name: 'New API node', base_url: 'https://gateway.example' },
        ]}
        customUpstreams={[]}
        keepManual
        onClose={() => {}}
      />
    )
    const dialog = within(
      screen.getByRole('dialog', { name: 'Review upstream cost import' })
    )
    await user.click(
      dialog.getByRole('button', { name: 'Fetch prices for review' })
    )
    await dialog.findByRole('checkbox', {
      name: 'Select model cost: upstream-model',
    })
    await user.click(
      dialog.getByRole('checkbox', { name: 'Select model cost: other-model' })
    )
    await user.click(dialog.getByRole('button', { name: 'Add Mapping' }))
    expect(
      dialog.getByText('Complete or remove unfinished mappings.')
    ).toBeVisible()
    expect(
      dialog.getByRole('button', { name: /Import selected/ })
    ).toBeDisabled()
    expect(
      dialog.getByRole('checkbox', {
        name: 'Select model cost: upstream-model',
      })
    ).toBeVisible()
    expect(
      dialog.getByRole('checkbox', { name: 'Select model cost: other-model' })
    ).toHaveAttribute('aria-disabled', 'true')
    const local = dialog
      .getAllByRole('combobox', { name: 'Local model name' })
      .at(-1)
    if (!local) throw new Error('Local model combobox not rendered')
    await user.click(local)
    await user.click(await dialog.findByRole('option', { name: 'gpt-4o' }))
    const target = dialog
      .getAllByRole('combobox', { name: 'Upstream Model Name' })
      .at(-1)
    if (!target) throw new Error('Upstream model combobox not rendered')
    await user.click(target)
    await user.click(
      await dialog.findByRole('option', { name: 'upstream-model' })
    )
    expect(
      dialog.getByRole('checkbox', {
        name: 'Select model cost: upstream-model',
      })
    ).toBeVisible()
    expect(
      dialog.getByRole('button', { name: /Import selected/ })
    ).toBeDisabled()
    expect(mocks.updateFundConfig).not.toHaveBeenCalled()
    expect(mocks.deriveModelCosts).not.toHaveBeenCalled()

    await waitFor(() =>
      expect(
        dialog.getByRole('button', { name: /Import selected/ })
      ).toBeEnabled()
    )
    await user.click(dialog.getByRole('button', { name: /Import selected/ }))

    await waitFor(() =>
      expect(mocks.previewModelCosts).toHaveBeenLastCalledWith({
        upstreams,
        model_mappings: mapped,
      })
    )
    await waitFor(() =>
      expect(mocks.deriveModelCosts).toHaveBeenCalledWith({
        upstreams,
        model_mappings: mapped,
        keep_manual: true,
        models: ['gpt-4o'],
      })
    )
    expect(mocks.previewModelCosts).toHaveBeenLastCalledWith({
      upstreams,
      model_mappings: mapped,
    })
    expect(mocks.updateFundConfig).toHaveBeenCalledWith({
      upstream_model_mappings: mapped,
    })
    expect(mocks.fetchFundUpstreamRatios).toHaveBeenCalledTimes(1)
  })

  it('saves a selected channel dashboard PAT without returning it and uses the saved credential for tests', async () => {
    const user = userEvent.setup()
    mocks.updateFundConfig.mockResolvedValue({ success: true })
    renderWithQueryClient(<FundCostSyncSection />)

    const tokenInput = await screen.findByLabelText(
      'Dashboard PAT for New API node'
    )
    await user.type(tokenInput, 'nap_private')
    await user.click(screen.getByRole('button', { name: 'Save token' }))

    await waitFor(() =>
      expect(mocks.updateFundConfig).toHaveBeenCalledWith({
        channel_credentials: { 7: 'nap_private' },
      })
    )
    expect(tokenInput).toHaveValue('')
    await user.click(screen.getByRole('checkbox', { name: 'New API node' }))
    await user.click(screen.getByRole('button', { name: 'Test connection' }))
    await waitFor(() =>
      expect(mocks.fetchFundUpstreamRatios).toHaveBeenCalledWith({
        upstreams: [
          { id: 7, name: 'New API node', base_url: 'https://gateway.example' },
        ],
        timeout: 20,
      })
    )
  })

  it('shows token configured state without exposing the saved PAT', async () => {
    mocks.apiGet.mockImplementation(async (path: string) => {
      if (path === '/api/fund/config') {
        return {
          data: {
            success: true,
            data: { custom_upstreams: [], channel_credentials: { 7: true } },
          },
        }
      }
      if (path === '/api/ratio_sync/channels') {
        return {
          data: {
            success: true,
            data: [
              {
                id: 7,
                name: 'New API node',
                base_url: 'https://gateway.example',
              },
            ],
          },
        }
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    renderWithQueryClient(<FundCostSyncSection />)
    expect(await screen.findByPlaceholderText(/PAT saved/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Clear token' })).toBeVisible()
  })

  it('tests selected upstreams and reports per-source health without deriving costs', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<FundCostSyncSection />)

    expect(
      await screen.findByText(/default path is \/api\/pricing/i)
    ).toBeVisible()
    await user.click(
      await screen.findByRole('checkbox', { name: /New API node/ })
    )
    await user.click(screen.getByRole('button', { name: 'Test connection' }))

    expect(await screen.findByText('Connection successful')).toBeVisible()
    expect(mocks.fetchFundUpstreamRatios).toHaveBeenCalledWith({
      upstreams: [
        {
          id: 7,
          name: 'New API node',
          base_url: 'https://gateway.example',
        },
      ],
      timeout: 20,
    })
    expect(mocks.deriveModelCosts).not.toHaveBeenCalled()
  })

  it('shows individual upstream failures rather than a successful aggregate state', async () => {
    const user = userEvent.setup()
    mocks.fetchFundUpstreamRatios.mockResolvedValue({
      success: true,
      data: {
        test_results: [
          { name: 'New API node', status: 'error', error: 'HTTP 502' },
        ],
      },
    })
    renderWithQueryClient(<FundCostSyncSection />)

    await user.click(
      await screen.findByRole('checkbox', { name: /New API node/ })
    )
    await user.click(screen.getByRole('button', { name: 'Test connection' }))

    expect(await screen.findByText('HTTP 502')).toBeVisible()
    expect(screen.queryByText('Connection successful')).not.toBeInTheDocument()
    expect(mocks.deriveModelCosts).not.toHaveBeenCalled()
  })

  it('tests a custom upstream that has a saved access token and sends no plaintext key round trip', async () => {
    const user = userEvent.setup()
    mocks.apiGet.mockImplementation(async (path: string) => {
      if (path === '/api/fund/config') {
        return {
          data: {
            success: true,
            data: {
              custom_upstreams: [
                {
                  name: 'Protected node',
                  base_url: 'https://upstream.example',
                  endpoint: '/api/pricing',
                  key_configured: true,
                },
              ],
            },
          },
        }
      }
      if (path === '/api/ratio_sync/channels') {
        return { data: { success: true, data: [] } }
      }
      throw new Error(`Unexpected request: ${path}`)
    })
    renderWithQueryClient(<FundCostSyncSection />)

    await screen.findByText('https://upstream.example')
    await user.click(screen.getByRole('button', { name: 'Test connection' }))

    await screen.findByText('Connection successful')
    expect(mocks.fetchFundUpstreamRatios).toHaveBeenCalledWith({
      upstreams: [
        {
          name: 'Protected node',
          base_url: 'https://upstream.example',
          endpoint: '/api/pricing',
          key: undefined,
        },
      ],
      timeout: 20,
    })
  })

  it('lets an operator search and select an existing model for manual cost entry', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<FundModelCostTable />)

    await user.click(
      await screen.findByRole('button', { name: 'Add model costs' })
    )
    const modelInput = await screen.findByRole('textbox', {
      name: 'Search models',
    })
    await user.type(modelInput, 'gpt-4o')
    await user.click(screen.getByRole('checkbox', { name: /gpt-4o/ }))
    await user.click(screen.getByRole('button', { name: 'Configure costs' }))
    await user.click(
      screen.getByRole('button', { name: 'Review confirmation' })
    )
    await user.click(screen.getByRole('button', { name: 'Add 1 models' }))

    await waitFor(() =>
      expect(mocks.createModelCost).toHaveBeenCalledWith(
        expect.objectContaining({ model_name: 'gpt-4o', price_type: 'token' })
      )
    )
  })

  it('fetches local models and retains selectable custom model entry in manual wizard', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(<FundModelCostTable />)

    await user.click(
      await screen.findByRole('button', { name: 'Add model costs' })
    )
    const modelInput = await screen.findByRole('textbox', {
      name: 'Search models',
    })
    await user.type(modelInput, 'private-model-v2')
    await user.click(screen.getByRole('button', { name: 'Add custom model' }))
    await user.click(screen.getByRole('button', { name: 'Configure costs' }))
    await user.click(
      screen.getByRole('button', { name: 'Review confirmation' })
    )
    expect(screen.getByRole('row', { name: /private-model-v2/ })).toBeVisible()
  })
})
