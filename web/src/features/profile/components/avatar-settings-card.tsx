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
import { ImagePlus, Loader2, RotateCcw, Save, UserCircle } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { UserAvatar } from '@/components/user-avatar'
import { isValidAvatarValue, readAvatarImageFile } from '@/lib/avatar'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { updateUserAvatar } from '../api'
import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'
import { AvatarCropDialog } from './avatar-crop-dialog'

interface AvatarSettingsCardProps {
  profile: UserProfile | null
  loading: boolean
  onProfileUpdate: () => void
}

export function AvatarSettingsCard(props: AvatarSettingsCardProps) {
  const { t } = useTranslation()
  const auth = useAuthStore((state) => state.auth)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [draftAvatar, setDraftAvatar] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [processingFile, setProcessingFile] = useState(false)
  const [cropSource, setCropSource] = useState<string | null>(null)
  const [cropOpen, setCropOpen] = useState(false)

  const savedAvatar = props.profile?.avatar ?? ''
  const avatarInput = draftAvatar ?? savedAvatar

  if (props.loading) {
    return (
      <TitledCard
        title={t('Avatar Settings')}
        description={t('Customize your profile avatar')}
        icon={<UserCircle className='h-4 w-4' />}
        iconTone='primary'
        disableHoverEffect
      >
        <div className='flex items-center gap-4'>
          <Skeleton className='size-16 rounded-2xl' />
          <div className='flex-1 space-y-2'>
            <Skeleton className='h-9 w-full' />
            <Skeleton className='h-4 w-2/3' />
          </div>
        </div>
      </TitledCard>
    )
  }

  const displayName = getDisplayName(props.profile ?? undefined)
  const avatarName = props.profile?.username || displayName
  const trimmedInput = avatarInput.trim()
  const isDirty = trimmedInput !== savedAvatar
  const isValid = isValidAvatarValue(trimmedInput)

  const saveAvatarValue = async (nextAvatar: string) => {
    const normalized = nextAvatar.trim()
    if (!isValidAvatarValue(normalized)) {
      toast.error(
        t('Avatar must be a valid HTTP(S) URL or PNG/JPEG/WebP/GIF image')
      )
      return
    }
    try {
      setSaving(true)
      const response = await updateUserAvatar(normalized)
      if (!response.success) {
        throw createServerError(response, t('Failed to update avatar'))
      }
      const saved = response.data?.avatar ?? normalized
      setDraftAvatar(null)
      if (auth.user) {
        auth.setUser({
          ...auth.user,
          avatar: saved,
        })
      }
      props.onProfileUpdate()
      toast.success(t('Avatar updated successfully'))
    } catch (error) {
      handleServerError(error, t('Failed to update avatar'))
    } finally {
      setSaving(false)
    }
  }

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    try {
      setProcessingFile(true)
      const { dataUrl, animated } = await readAvatarImageFile(file)
      if (animated) {
        // Animated GIFs cannot be re-encoded on canvas; upload them as-is.
        setDraftAvatar(dataUrl)
        await saveAvatarValue(dataUrl)
        return
      }
      setCropSource(dataUrl)
      setCropOpen(true)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t('Failed to process image')
      toast.error(t(message))
    } finally {
      setProcessingFile(false)
    }
  }

  const handleCropped = async (dataUrl: string) => {
    setDraftAvatar(dataUrl)
    setCropOpen(false)
    setCropSource(null)
    await saveAvatarValue(dataUrl)
  }

  return (
    <TitledCard
      title={t('Avatar Settings')}
      description={t('Upload an image or set a custom avatar URL')}
      icon={<UserCircle className='h-4 w-4' />}
      iconTone='primary'
      disableHoverEffect
    >
      <div className='flex flex-col gap-4 sm:flex-row sm:items-start'>
        <div className='flex items-center gap-3 sm:flex-col sm:items-center'>
          <UserAvatar
            avatar={isValid ? trimmedInput : savedAvatar}
            name={avatarName}
            alt={displayName}
            className='ring-border size-16 rounded-2xl text-lg ring-1'
            imageClassName='rounded-2xl'
            fallbackClassName='rounded-2xl'
          />
          <input
            ref={fileInputRef}
            type='file'
            accept='image/png,image/jpeg,image/webp,image/gif'
            className='hidden'
            onChange={handleFileChange}
            aria-label={t('Upload avatar image')}
          />
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={saving || processingFile}
            onClick={() => fileInputRef.current?.click()}
          >
            {processingFile ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <ImagePlus className='size-4' />
            )}
            {t('Upload Image')}
          </Button>
          <AvatarCropDialog
            key={cropSource ?? 'empty'}
            open={cropOpen}
            source={cropSource}
            onOpenChange={(open) => {
              setCropOpen(open)
              if (!open) setCropSource(null)
            }}
            onCropped={handleCropped}
          />
        </div>

        <div className='min-w-0 flex-1 space-y-3'>
          <div className='space-y-1.5'>
            <Label htmlFor='profile-avatar-url'>{t('Avatar URL')}</Label>
            <Input
              id='profile-avatar-url'
              value={avatarInput}
              onChange={(e) => setDraftAvatar(e.target.value)}
              placeholder='https://example.com/avatar.png'
              disabled={saving || processingFile}
            />
            <p className='text-muted-foreground text-xs'>
              {t(
                'Supports HTTP(S) image links (e.g. QQ/GitHub avatars) or uploaded PNG/JPEG/WebP/GIF images up to 256 KB. Uploaded images can be cropped and zoomed before saving.'
              )}
            </p>
            {!isValid && (
              <p className='text-destructive text-xs'>
                {t(
                  'Avatar must be a valid HTTP(S) URL or PNG/JPEG/WebP/GIF image'
                )}
              </p>
            )}
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <Button
              type='button'
              size='sm'
              disabled={saving || processingFile || !isDirty || !isValid}
              onClick={() => void saveAvatarValue(trimmedInput)}
            >
              {saving ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Save className='size-4' />
              )}
              {t('Save Avatar')}
            </Button>
            {(savedAvatar !== '' || trimmedInput !== '') && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={saving || processingFile}
                onClick={() => {
                  if (savedAvatar !== '') {
                    void saveAvatarValue('')
                  } else {
                    setDraftAvatar(null)
                  }
                }}
              >
                <RotateCcw className='size-4' />
                {t('Reset to Default')}
              </Button>
            )}
          </div>
        </div>
      </div>
    </TitledCard>
  )
}
