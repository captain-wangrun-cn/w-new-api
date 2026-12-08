import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { FundManagement } from '../index'

vi.mock('@/components/layout', () => {
  const SectionPageLayout = (props: { children: React.ReactNode }) => (
    <main>{props.children}</main>
  )
  SectionPageLayout.Title = (props: { children: React.ReactNode }) => (
    <h1>{props.children}</h1>
  )
  SectionPageLayout.Actions = (props: { children: React.ReactNode }) => (
    <div>{props.children}</div>
  )
  SectionPageLayout.Content = (props: { children: React.ReactNode }) => (
    <section>{props.children}</section>
  )
  return { SectionPageLayout }
})
vi.mock('../components/fund-position-panel', () => ({
  FundPositionPanel: () => <div>Fund position panel</div>,
}))
vi.mock('../components/fund-overview-workspace', () => ({
  FundOverviewWorkspace: () => <div>Overview workspace content</div>,
}))
vi.mock('../components/fund-monthly-workspace', () => ({
  FundMonthlyWorkspace: () => <div>Monthly workspace content</div>,
}))
vi.mock('../components/fund-monthly-chart', () => ({
  FundMonthlyChart: (props: { rows: { month: string }[] }) => (
    <div
      role='img'
      aria-label={`Fund monthly chart: ${props.rows.map((row) => row.month).join(', ')}`}
    />
  ),
}))
vi.mock('../components/fund-cost-workspace', () => ({
  FundCostWorkspace: () => <div>Cost workspace content</div>,
}))
vi.mock('../components/fund-ledger-workspace', () => ({
  FundLedgerWorkspace: () => <div>Fund ledger content</div>,
}))
vi.mock('../components/fund-dialogs', () => ({ FundDialogs: () => null }))

async function renderFundManagement() {
  const router = createRouter({
    routeTree: createRootRoute({ component: FundManagement }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

describe('fund management workspaces', () => {
  it('opens on overview and keeps all four workspaces keyboard reachable', async () => {
    const user = userEvent.setup()
    await renderFundManagement()

    const tablist = screen.getByRole('tablist', {
      name: 'Fund management workspaces',
    })
    expect(within(tablist).getAllByRole('tab')).toHaveLength(4)
    expect(screen.getByText('Fund position panel')).toBeInTheDocument()
    expect(screen.getByText('Overview workspace content')).toBeInTheDocument()

    const costs = within(tablist).getByRole('tab', { name: 'Costs & Models' })
    await user.click(costs)
    expect(costs).toHaveAttribute('aria-selected', 'true')
    expect(
      await screen.findByRole('button', { name: 'Configure model costs' })
    ).toHaveAttribute('href', '/models/costs')
    expect(
      screen.getByText('Model cost settings have moved to model management.')
    ).toBeVisible()

    await user.keyboard('{ArrowRight}')
    const monthly = within(tablist).getByRole('tab', {
      name: 'Monthly Analysis',
    })
    expect(monthly).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(monthly).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Monthly workspace content')).toBeInTheDocument()

    await user.keyboard('{ArrowRight}')
    const ledger = within(tablist).getByRole('tab', { name: 'Fund Ledger' })
    expect(ledger).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(ledger).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Fund ledger content')).toBeInTheDocument()
  })
})
