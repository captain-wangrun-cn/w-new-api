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
import { useMemo } from 'react'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { cn } from '@/lib/utils'

export interface UserAvatarProps {
  avatar?: string | null
  name: string
  alt?: string
  size?: 'default' | 'sm' | 'lg'
  className?: string
  imageClassName?: string
  fallbackClassName?: string
}

export function UserAvatar(props: UserAvatarProps) {
  const safeName = props.name || '?'
  const fallback = getUserAvatarFallback(safeName)
  const fallbackStyle = useMemo(
    () => getUserAvatarStyle(safeName),
    [safeName]
  )
  const avatarSrc = props.avatar?.trim()

  return (
    <Avatar size={props.size} className={props.className}>
      {avatarSrc ? (
        <AvatarImage
          src={avatarSrc}
          alt={props.alt ?? safeName}
          className={props.imageClassName}
        />
      ) : null}
      <AvatarFallback
        className={cn('font-semibold text-white', props.fallbackClassName)}
        style={fallbackStyle}
      >
        {fallback}
      </AvatarFallback>
    </Avatar>
  )
}
