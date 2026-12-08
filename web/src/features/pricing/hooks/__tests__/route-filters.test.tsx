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
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import type { PricingModel } from '../../types'
import { useFilters } from '../use-filters'

const models: PricingModel[] = [
  {
    id: 1,
    model_name: 'alpha-chat',
    vendor_name: 'Vendor A',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
  },
  {
    id: 2,
    model_name: 'beta-chat',
    vendor_name: 'Vendor B',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
  },
]

function FilterCatalog() {
  const filters = useFilters(models)
  return (
    <>
      <label>
        Search models
        <input
          value={filters.searchInput}
          onChange={(event) => filters.setSearchInput(event.target.value)}
        />
      </label>
      <button type='button' onClick={filters.clearSearch}>
        Clear search
      </button>
      <button type='button' onClick={() => filters.setVendorFilter('Vendor B')}>
        Vendor B
      </button>
      <button type='button' onClick={filters.clearFilters}>
        Reset filters
      </button>
      <output aria-label='View mode'>{filters.viewMode}</output>
      <output aria-label='Token unit'>{filters.tokenUnit}</output>
      <ul aria-label='Models'>
        {filters.filteredModels.map((model) => (
          <li key={model.id}>{model.model_name}</li>
        ))}
      </ul>
    </>
  )
}

function renderCatalog(entry: string) {
  const root = createRootRoute({
    errorComponent: () => <p role='alert'>Catalog route failed</p>,
  })
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const modelSquare = createRoute({
    getParentRoute: () => authenticated,
    path: '/model-square',
    component: FilterCatalog,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const pricing = createRoute({
    getParentRoute: () => root,
    path: '/pricing/',
    component: FilterCatalog,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      authenticated.addChildren([modelSquare]),
      pricing,
    ]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  })
  render(<RouterProvider router={router} />)
}

describe('shared pricing filters with real router matches', () => {
  it.each(['/model-square', '/pricing/'])(
    'opening %s reads its own search parameters without requiring the other route',
    async (path) => {
      renderCatalog(`${path}?search=alpha&view=table&tokenUnit=K`)

      expect(await screen.findByRole('textbox', { name: 'Search models' }))
        .toHaveValue('alpha')
      expect(screen.getByLabelText('View mode')).toHaveTextContent('table')
      expect(screen.getByLabelText('Token unit')).toHaveTextContent('K')
      expect(screen.getByText('alpha-chat')).toBeVisible()
      expect(screen.queryByText('beta-chat')).not.toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
  )

  it('changing and clearing filters on model-square updates the catalog without navigating to pricing', async () => {
    renderCatalog('/model-square?search=alpha')
    const user = userEvent.setup()
    await screen.findByRole('textbox', { name: 'Search models' })

    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    await user.click(screen.getByRole('button', { name: 'Vendor B' }))
    expect(screen.getByText('beta-chat')).toBeVisible()
    expect(screen.queryByText('alpha-chat')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    await user.type(screen.getByRole('textbox', { name: 'Search models' }), 'beta')
    await waitFor(() => {
      expect(screen.getByText('beta-chat')).toBeVisible()
      expect(screen.queryByText('alpha-chat')).not.toBeInTheDocument()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
