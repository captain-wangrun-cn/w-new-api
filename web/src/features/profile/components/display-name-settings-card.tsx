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
import { Loader2, Save, UserRoundPen } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { updateUserDisplayName } from '../api'
import type { UserProfile } from '../types'

const MAX_DISPLAY_NAME_LENGTH = 20

interface DisplayNameSettingsCardProps {
  profile: UserProfile | null
  loading: boolean
  onProfileUpdate: () => void
}

export function DisplayNameSettingsCard(props: DisplayNameSettingsCardProps) {
  const { t } = useTranslation()
  const auth = useAuthStore((state) => state.auth)
  const [draftName, setDraftName] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const savedName = props.profile?.display_name ?? ''

  if (props.loading) {
    return (
      <TitledCard
        title={t('Display Name')}
        description={t('Set the name shown across the site')}
        icon={<UserRoundPen className='h-4 w-4' />}
        iconTone='info'
        disableHoverEffect
      >
        <div className='space-y-2'>
          <Skeleton className='h-9 w-full' />
          <Skeleton className='h-4 w-2/3' />
        </div>
      </TitledCard>
    )
  }

  const nameValue = draftName ?? savedName
  const trimmed = nameValue.trim()
  const isDirty = trimmed !== savedName
  const isValid =
    trimmed !== '' && [...trimmed].length <= MAX_DISPLAY_NAME_LENGTH

  const handleSave = async () => {
    if (!isValid) return
    try {
      setSaving(true)
      const response = await updateUserDisplayName(trimmed)
      if (!response.success) {
        throw createServerError(response, t('Failed to update display name'))
      }
      const saved = response.data?.display_name ?? trimmed
      setDraftName(saved)
      if (auth.user) {
        auth.setUser({ ...auth.user, display_name: saved })
      }
      props.onProfileUpdate()
      toast.success(t('Display name updated successfully'))
    } catch (error) {
      handleServerError(error, t('Failed to update display name'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <TitledCard
      title={t('Display Name')}
      description={t('Set the name shown across the site')}
      icon={<UserRoundPen className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
    >
      <div className='space-y-3'>
        <div className='space-y-1.5'>
          <Label htmlFor='profile-display-name'>{t('Display Name')}</Label>
          <Input
            id='profile-display-name'
            value={nameValue}
            maxLength={MAX_DISPLAY_NAME_LENGTH}
            placeholder={props.profile?.username}
            disabled={saving}
            onChange={(event) => setDraftName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && isDirty && isValid) {
                event.preventDefault()
                void handleSave()
              }
            }}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Up to {{count}} characters. Leave it empty to use your username.',
              {
                count: MAX_DISPLAY_NAME_LENGTH,
              }
            )}
          </p>
          {trimmed === '' && (
            <p className='text-destructive text-xs'>
              {t('Display name cannot be empty')}
            </p>
          )}
        </div>
        <Button
          type='button'
          size='sm'
          disabled={saving || !isDirty || !isValid}
          onClick={() => void handleSave()}
        >
          {saving ? (
            <Loader2 className='size-4 animate-spin' />
          ) : (
            <Save className='size-4' />
          )}
          {t('Save Display Name')}
        </Button>
      </div>
    </TitledCard>
  )
}
