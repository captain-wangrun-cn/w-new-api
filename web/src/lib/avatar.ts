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
import type { CSSProperties } from 'react'

export type UserAvatarStyle = Pick<CSSProperties, 'backgroundColor' | 'color'>

export const MAX_AVATAR_IMAGE_BYTES = 256 * 1024
export const AVATAR_OUTPUT_SIZE = 256
export const MIN_AVATAR_ZOOM = 1
export const MAX_AVATAR_ZOOM = 4

/** Pan/zoom applied to a source image; offsets are in viewport pixels. */
export interface AvatarCrop {
  zoom: number
  offsetX: number
  offsetY: number
}

export const DEFAULT_AVATAR_CROP: AvatarCrop = {
  zoom: MIN_AVATAR_ZOOM,
  offsetX: 0,
  offsetY: 0,
}

function hashString(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  }
  return hash
}

export function getUserAvatarStyle(name: string): UserAvatarStyle {
  const hash = hashString(name)
  const hue = hash % 360
  const saturation = 54 + (hash % 8)
  const lightness = 52 + ((hash >> 4) % 8)

  return {
    backgroundColor: `hsl(${hue} ${saturation}% ${lightness}%)`,
    color: 'white',
  }
}

export function getUserAvatarFallback(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?'
}

export function isValidAvatarValue(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (/[\r\n\t]/.test(trimmed)) return false
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        Boolean(parsed.host) &&
        trimmed.length <= 2048
      )
    } catch {
      return false
    }
  }
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(
    trimmed
  )
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read image file'))
      }
    })
    reader.addEventListener('error', () =>
      reject(new Error('Failed to read image file'))
    )
    reader.readAsDataURL(file)
  })
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.addEventListener('load', () => resolve(img))
    img.addEventListener('error', () =>
      reject(new Error('Failed to load image file'))
    )
    img.src = source
  })
}

/**
 * Reads an uploaded image into a data URL and reports whether it animates
 * (GIF), in which case it is uploaded as-is and cannot be cropped.
 */
export async function readAvatarImageFile(file: File): Promise<{
  dataUrl: string
  animated: boolean
}> {
  const allowedTypes = [
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
  ]
  if (!allowedTypes.includes(file.type.toLowerCase())) {
    throw new Error('Please choose a PNG, JPEG, WebP, or GIF image')
  }

  const dataUrl = await readFileAsDataUrl(file)
  const animated = file.type.toLowerCase() === 'image/gif'
  if (animated && file.size > MAX_AVATAR_IMAGE_BYTES) {
    throw new Error('GIF avatar image must be 256 KB or smaller')
  }
  return { dataUrl, animated }
}

/**
 * Renders the crop selection to a square 256x256 image, stepping compression
 * down until the data URL fits the backend's 256 KB avatar limit. Zoom is
 * relative to the image fitted to cover the square viewport, and offsets are
 * viewport pixels; the default crop is a centered cover crop.
 */
export async function renderCroppedAvatar(
  source: string,
  crop: AvatarCrop,
  viewportSize: number
): Promise<string> {
  const img = await loadImage(source)
  const coverScale = viewportSize / Math.min(img.width, img.height)
  const outputScale = AVATAR_OUTPUT_SIZE / viewportSize
  const drawWidth = img.width * coverScale * crop.zoom * outputScale
  const drawHeight = img.height * coverScale * crop.zoom * outputScale
  const drawX =
    (AVATAR_OUTPUT_SIZE - drawWidth) / 2 + crop.offsetX * outputScale
  const drawY =
    (AVATAR_OUTPUT_SIZE - drawHeight) / 2 + crop.offsetY * outputScale

  const canvas = document.createElement('canvas')
  canvas.width = AVATAR_OUTPUT_SIZE
  canvas.height = AVATAR_OUTPUT_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas is unavailable in this browser')
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight)

  for (const mime of ['image/webp', 'image/jpeg', 'image/png']) {
    for (const quality of [0.88, 0.72, 0.55]) {
      const dataUrl = canvas.toDataURL(mime, quality)
      const base64Part = dataUrl.split(',')[1] ?? ''
      const estimatedBytes = Math.ceil((base64Part.length * 3) / 4)
      if (
        dataUrl.startsWith(`data:${mime};base64,`) &&
        estimatedBytes <= MAX_AVATAR_IMAGE_BYTES
      ) {
        return dataUrl
      }
    }
  }
  throw new Error('Processed avatar image exceeds 256 KB')
}

/** Center-crops an image to 256x256 without user interaction. */
export async function processAvatarImageFile(file: File): Promise<string> {
  const { dataUrl, animated } = await readAvatarImageFile(file)
  if (animated) return dataUrl
  return renderCroppedAvatar(dataUrl, DEFAULT_AVATAR_CROP, AVATAR_OUTPUT_SIZE)
}
