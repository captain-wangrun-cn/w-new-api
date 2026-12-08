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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import {
  isValidAvatarValue,
  renderCroppedAvatar,
  DEFAULT_AVATAR_CROP,
} from '@/lib/avatar'
import { useAuthStore } from '@/stores/auth-store'

import { AvatarSettingsCard } from '../components/avatar-settings-card'
import { DisplayNameSettingsCard } from '../components/display-name-settings-card'
import type { UserProfile } from '../types'

const originalAuth = useAuthStore.getState().auth

const baseProfile: UserProfile = {
  id: 1,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  group: 'default',
  quota: 1000000,
  used_quota: 0,
  request_count: 0,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
  avatar: '',
}

describe('AvatarSettingsCard and avatar validation', () => {
  beforeEach(() => {
    useAuthStore.setState({
      auth: {
        ...originalAuth,
        user: { id: 1, username: 'alice', display_name: 'Alice', role: 1 },
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ auth: originalAuth })
  })

  it('validates HTTP(S) and raster image data URIs while rejecting SVG/scripts', () => {
    expect(isValidAvatarValue('')).toBe(true)
    expect(isValidAvatarValue('https://example.com/a.png')).toBe(true)
    expect(isValidAvatarValue('data:image/webp;base64,UklGRg==')).toBe(true)
    expect(isValidAvatarValue('javascript:alert(1)')).toBe(false)
    expect(isValidAvatarValue('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
  })

  it('saves an avatar URL, updates auth store, and resets back to default', async () => {
    const user = userEvent.setup()
    const onProfileUpdate = vi.fn()
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: { avatar: 'https://q1.qlogo.cn/g?b=qq&nk=10001&s=640' },
      },
    })

    const { rerender } = render(
      <AvatarSettingsCard
        profile={baseProfile}
        loading={false}
        onProfileUpdate={onProfileUpdate}
      />
    )

    const urlInput = screen.getByLabelText('Avatar URL')
    await user.type(urlInput, 'https://q1.qlogo.cn/g?b=qq&nk=10001&s=640')

    const saveBtn = screen.getByRole('button', { name: 'Save Avatar' })
    expect(saveBtn).not.toBeDisabled()
    await user.click(saveBtn)

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/user/self', {
        avatar: 'https://q1.qlogo.cn/g?b=qq&nk=10001&s=640',
      })
    })
    expect(useAuthStore.getState().auth.user?.avatar).toBe(
      'https://q1.qlogo.cn/g?b=qq&nk=10001&s=640'
    )
    expect(onProfileUpdate).toHaveBeenCalledTimes(1)

    // Re-render with saved avatar and test Reset to Default
    putSpy.mockResolvedValueOnce({
      data: { success: true, data: { avatar: '' } },
    })
    rerender(
      <AvatarSettingsCard
        profile={{
          ...baseProfile,
          avatar: 'https://q1.qlogo.cn/g?b=qq&nk=10001&s=640',
        }}
        loading={false}
        onProfileUpdate={onProfileUpdate}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Reset to Default' }))
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/user/self', { avatar: '' })
    })
    expect(useAuthStore.getState().auth.user?.avatar).toBe('')
  })
})

describe('avatar cropping', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws a centered cover crop by default and honors pan/zoom offsets', async () => {
    // 400x200 source: cover scale makes the short side fill the 256 viewport.
    const image = { width: 400, height: 200 } as HTMLImageElement
    const drawImage = vi.fn()
    const context = {
      imageSmoothingQuality: 'low',
      drawImage,
    } as unknown as CanvasRenderingContext2D
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/webp;base64,UklGRg=='
    )
    vi.stubGlobal(
      'Image',
      class {
        width = image.width
        height = image.height
        listeners = new Map<string, () => void>()
        addEventListener(type: string, handler: () => void) {
          this.listeners.set(type, handler)
        }
        set src(_value: string) {
          queueMicrotask(() => this.listeners.get('load')?.())
        }
      }
    )

    await renderCroppedAvatar(
      'data:image/png;base64,AAAA',
      DEFAULT_AVATAR_CROP,
      256
    )
    const [img, dx, dy, dw, dh] = drawImage.mock.calls[0]
    expect(img).toHaveProperty('width', 400)
    // 400x200 covered into 256 => 512x256 drawn, centered horizontally.
    expect([dw, dh]).toEqual([512, 256])
    expect([dx, dy]).toEqual([-128, 0])

    drawImage.mockClear()
    await renderCroppedAvatar(
      'data:image/png;base64,AAAA',
      { zoom: 2, offsetX: 10, offsetY: -20 },
      256
    )
    const [, dx2, dy2, dw2, dh2] = drawImage.mock.calls[0]
    expect([dw2, dh2]).toEqual([1024, 512])
    expect([dx2, dy2]).toEqual([-374, -148])

    vi.unstubAllGlobals()
  })
})

describe('DisplayNameSettingsCard', () => {
  const originalAuth = useAuthStore.getState().auth

  beforeEach(() => {
    useAuthStore.setState({
      auth: {
        ...originalAuth,
        user: { id: 1, username: 'alice', display_name: 'Alice', role: 1 },
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ auth: originalAuth })
  })

  it('saves a trimmed display name and syncs the auth store', async () => {
    const user = userEvent.setup()
    const onProfileUpdate = vi.fn()
    const putSpy = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, data: { display_name: 'Alice Renamed' } },
    })

    render(
      <DisplayNameSettingsCard
        profile={baseProfile}
        loading={false}
        onProfileUpdate={onProfileUpdate}
      />
    )

    const input = screen.getByLabelText('Display Name')
    await user.clear(input)
    await user.type(input, '  Alice Renamed  ')
    await user.click(screen.getByRole('button', { name: 'Save Display Name' }))

    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith('/api/user/self', {
        display_name: 'Alice Renamed',
      })
    })
    expect(useAuthStore.getState().auth.user?.display_name).toBe(
      'Alice Renamed'
    )
    expect(onProfileUpdate).toHaveBeenCalledTimes(1)
  })

  it('disables saving an empty display name', async () => {
    const user = userEvent.setup()
    render(
      <DisplayNameSettingsCard
        profile={baseProfile}
        loading={false}
        onProfileUpdate={vi.fn()}
      />
    )

    await user.clear(screen.getByLabelText('Display Name'))
    expect(screen.getByText('Display name cannot be empty')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Save Display Name' })
    ).toBeDisabled()
  })
})
