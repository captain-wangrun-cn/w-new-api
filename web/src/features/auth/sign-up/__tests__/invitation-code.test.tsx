import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { SignUpForm } from '../components/sign-up-form'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

test('mandatory invitation field is editable, retained for OAuth and sent with password registration', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {
    register_aff_code_required: true,
    oauth_register_enabled: false,
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: SignUpForm }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({
      data: {
        success: false,
        message: 'A valid invitation code is required to register',
      },
    })
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    const code = await screen.findByRole('textbox', { name: 'Invitation Code' })
    expect(code).toBeRequired()
    await user.type(code, 'invite-source')
    expect(localStorage.getItem('aff')).toBe('invite-source')
    await user.type(
      screen.getByRole('textbox', { name: 'Username' }),
      'new-user'
    )
    await user.type(
      screen.getByLabelText('Password', { exact: true }),
      'invitation-password'
    )
    await user.type(
      screen.getByLabelText('Confirm password', { exact: true }),
      'invitation-password'
    )
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/user/register',
        expect.objectContaining({
          aff_code: 'invite-source',
          username: 'new-user',
        }),
        expect.anything()
      )
    )
  } finally {
    view.unmount()
    client.clear()
  }
})
