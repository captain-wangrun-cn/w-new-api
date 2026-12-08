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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'

import {
  adminCancelRedPacket,
  cancelRedPacket,
  type RedPacket,
} from '../api'

interface CancelRedPacketDialogProps {
  packet: RedPacket | null
  isAdmin: boolean
  mode?: 'self' | 'admin'
  onOpenChange: (open: boolean) => void
  onCancelled?: (packet: RedPacket) => Promise<void> | void
}

export function CancelRedPacketDialog(props: CancelRedPacketDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [releaseDailySlot, setReleaseDailySlot] = useState(false)

  const cancelMutation = useMutation({
    mutationFn: async () => {
      const target = props.packet
      if (!target) {
        throw new Error('Red packet not found')
      }
      if (props.mode === 'admin') {
        return adminCancelRedPacket(
          target.id,
          props.isAdmin && releaseDailySlot
        )
      }
      return cancelRedPacket(target.code, props.isAdmin && releaseDailySlot)
    },
    onSuccess: async (updated) => {
      toast.success(
        t('Red packet cancelled and {{quota}} refunded to sender wallet', {
          quota: formatQuotaWithCurrency(updated.refunded_quota ?? 0),
        })
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['red-packets'] }),
        queryClient.invalidateQueries({
          queryKey: ['red-packet', updated.code],
        }),
        queryClient.invalidateQueries({ queryKey: ['admin-red-packets'] }),
      ])
      setReleaseDailySlot(false)
      props.onOpenChange(false)
      if (props.onCancelled) {
        await props.onCancelled(updated)
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to cancel red packet'))
    },
  })

  const packet = props.packet
  const senderName =
    packet?.sender_display_name || packet?.sender_username || t('User')

  return (
    <Dialog
      open={Boolean(packet)}
      onOpenChange={(nextOpen) => {
        if (!cancelMutation.isPending) {
          if (!nextOpen) {
            setReleaseDailySlot(false)
          }
          props.onOpenChange(nextOpen)
        }
      }}
      title={t('Cancel & Refund Red Packet')}
      description={t(
        'Unclaimed balance will be refunded immediately to the sender wallet. Claimed shares remain unchanged.'
      )}
      contentClassName='sm:max-w-md'
      footer={
        <div className='flex justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={cancelMutation.isPending}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            variant='destructive'
            disabled={cancelMutation.isPending || !packet}
            onClick={() => cancelMutation.mutate()}
          >
            {cancelMutation.isPending ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <RotateCcw className='size-4' />
            )}
            {cancelMutation.isPending
              ? t('Refunding...')
              : t('Confirm Cancel & Refund')}
          </Button>
        </div>
      }
    >
      {packet && (
        <div className='space-y-4 text-sm'>
          <div className='bg-muted/40 space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>{t('Sender')}</span>
              <span className='font-medium'>{senderName}</span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Remaining shares')}
              </span>
              <span className='font-mono'>
                {packet.remaining_count} / {packet.total_count}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Refund amount')}
              </span>
              <span className='text-primary font-mono font-semibold'>
                {formatQuotaWithCurrency(packet.remaining_quota)}
              </span>
            </div>
          </div>

          {props.isAdmin && (
            <div className='flex items-center justify-between gap-3 rounded-lg border p-3'>
              <div className='space-y-0.5'>
                <Label
                  htmlFor='release-daily-slot-switch'
                  className='text-sm font-medium'
                >
                  {t("Release today's site-wide daily quota slot")}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Allows users to send another red packet today after cancelling this one.'
                  )}
                </p>
              </div>
              <Switch
                id='release-daily-slot-switch'
                checked={releaseDailySlot}
                disabled={cancelMutation.isPending}
                onCheckedChange={setReleaseDailySlot}
              />
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}
