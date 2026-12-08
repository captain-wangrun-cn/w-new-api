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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { NotificationPopover } from '@/components/notification-popover'

const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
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
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

function Notifications(props: { notice?: string; loading?: boolean }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'notice' | 'announcements'>('notice')
  return (
    <NotificationPopover
      open={open}
      onOpenChange={setOpen}
      unreadCount={1}
      activeTab={tab}
      onTabChange={setTab}
      notice={props.notice ?? ''}
      announcements={[
        {
          id: 1,
          content: '**Scheduled maintenance**',
          extra: 'No data will be lost.',
        },
      ]}
      loading={props.loading ?? false}
    />
  )
}

describe('notification dialog', () => {
  it('opens a modal from the bell, switches announcement tabs and closes with Escape', async () => {
    const user = userEvent.setup()
    render(<Notifications notice='**Platform notice**' />)
    const bell = screen.getByRole('button', { name: 'Notifications' })
    await user.click(bell)
    const dialog = screen.getByRole('dialog', { name: 'System Announcements' })
    expect(
      document.querySelector('[data-slot="dialog-overlay"]')
    ).not.toBeNull()
    expect(bell.closest('[aria-hidden="true"]')).not.toBeNull()
    expect(within(dialog).getByText('Platform notice')).toBeVisible()
    await user.click(within(dialog).getByRole('tab', { name: 'Timeline' }))
    expect(within(dialog).getByText('Scheduled maintenance')).toBeVisible()
    expect(within(dialog).getByText('No data will be lost.')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(bell).toHaveFocus()
  })

  it('shows an empty notice and supports closing and reopening the modal', async () => {
    const user = userEvent.setup()
    render(<Notifications />)
    await user.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(screen.getByText('No announcements at this time')).toBeVisible()
    await user.click(
      within(screen.getByRole('dialog')).getAllByRole('button', {
        name: 'Close',
      })[0]
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Notifications' }))
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('shows loading in the dialog without displaying stale notice content', async () => {
    const user = userEvent.setup()
    render(<Notifications loading notice='stale notice' />)
    await user.click(screen.getByRole('button', { name: 'Notifications' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Loading...')).toBeVisible()
    expect(within(dialog).queryByText('stale notice')).not.toBeInTheDocument()
  })
})
