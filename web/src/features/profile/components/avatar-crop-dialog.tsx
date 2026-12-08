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
import { Loader2, RotateCcw, ZoomIn } from 'lucide-react'
import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import {
  DEFAULT_AVATAR_CROP,
  MAX_AVATAR_ZOOM,
  MIN_AVATAR_ZOOM,
  renderCroppedAvatar,
  type AvatarCrop,
} from '@/lib/avatar'
import { handleServerError } from '@/lib/handle-server-error'

// The viewport and the exported crop share this pixel size, so drag offsets
// can be handed to the renderer as-is.
const VIEWPORT_SIZE = 256

interface AvatarCropDialogProps {
  open: boolean
  source: string | null
  onOpenChange: (open: boolean) => void
  onCropped: (dataUrl: string) => Promise<void>
}

interface DragState {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
}

export function AvatarCropDialog(props: AvatarCropDialogProps) {
  const { t } = useTranslation()
  const dragRef = useRef<DragState | null>(null)
  const [crop, setCrop] = useState<AvatarCrop>(DEFAULT_AVATAR_CROP)
  const [applying, setApplying] = useState(false)
  const [dragging, setDragging] = useState(false)

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!props.source || applying) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: crop.offsetX,
      originY: crop.offsetY,
    }
    setDragging(true)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setCrop((current) => ({
      ...current,
      offsetX: drag.originX + (event.clientX - drag.startX),
      offsetY: drag.originY + (event.clientY - drag.startY),
    }))
  }

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragging(false)
  }

  const handleApply = async () => {
    if (!props.source) return
    try {
      setApplying(true)
      const dataUrl = await renderCroppedAvatar(
        props.source,
        crop,
        VIEWPORT_SIZE
      )
      await props.onCropped(dataUrl)
    } catch (error) {
      handleServerError(error, t('Failed to process image'))
    } finally {
      setApplying(false)
    }
  }

  const zoom = Math.round(crop.zoom * 100)

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!applying) props.onOpenChange(open)
      }}
      title={t('Crop Avatar')}
      description={t('Drag the image to reposition it, then adjust the zoom.')}
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={applying}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            size='sm'
            disabled={applying || !props.source}
            onClick={() => void handleApply()}
          >
            {applying && <Loader2 className='size-4 animate-spin' />}
            {t('Apply')}
          </Button>
        </>
      }
    >
      <div className='flex flex-col items-center gap-4'>
        <div
          role='img'
          aria-label={t('Crop Avatar')}
          className='border-border bg-muted relative touch-none overflow-hidden rounded-2xl border select-none'
          style={{
            width: VIEWPORT_SIZE,
            height: VIEWPORT_SIZE,
            cursor: dragging ? 'grabbing' : 'grab',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        >
          {props.source && (
            <img
              src={props.source}
              alt=''
              draggable={false}
              className='pointer-events-none absolute inset-0 h-full w-full object-cover'
              style={{
                transform: `translate(${crop.offsetX}px, ${crop.offsetY}px) scale(${crop.zoom})`,
              }}
            />
          )}
          <div className='pointer-events-none absolute inset-0 rounded-2xl shadow-[inset_0_0_0_9999px_rgba(0,0,0,0.35)]' />
          <div className='border-background/90 pointer-events-none absolute inset-0 rounded-2xl border-2' />
        </div>

        <div className='flex w-full items-center gap-3'>
          <ZoomIn className='text-muted-foreground size-4 shrink-0' />
          <Label htmlFor='avatar-crop-zoom' className='sr-only'>
            {t('Zoom')}
          </Label>
          <Slider
            id='avatar-crop-zoom'
            min={MIN_AVATAR_ZOOM * 100}
            max={MAX_AVATAR_ZOOM * 100}
            step={1}
            value={[zoom]}
            disabled={applying || !props.source}
            onValueChange={(value) => {
              const next = Array.isArray(value) ? value[0] : value
              setCrop((current) => ({
                ...current,
                zoom: Number(next) / 100,
              }))
            }}
          />
          <span className='text-muted-foreground w-10 shrink-0 text-end text-xs tabular-nums'>
            {zoom}%
          </span>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className='size-7 shrink-0'
            aria-label={t('Reset to Default')}
            disabled={applying || !props.source}
            onClick={() => setCrop(DEFAULT_AVATAR_CROP)}
          >
            <RotateCcw className='size-4' />
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
