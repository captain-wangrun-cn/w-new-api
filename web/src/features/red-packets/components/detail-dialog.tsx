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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Crown, Gift, Loader2, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { UserAvatar } from '@/components/user-avatar'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { formatDateTimeObject } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

import {
  claimRedPacket,
  getEffectiveRedPacketStatus,
  getRedPacketDetail,
} from '../api'
import { CancelRedPacketDialog } from './cancel-dialog'

interface RedPacketDetailDialogProps {
  code: string | null
  onOpenChange: (open: boolean) => void
  onClaimed: () => Promise<void> | void
}

export function RedPacketDetailDialog(props: RedPacketDetailDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const [cancelOpen, setCancelOpen] = useState(false)

  const detailQuery = useQuery({
    queryKey: ['red-packet', props.code],
    queryFn: () => getRedPacketDetail(props.code ?? ''),
    enabled: Boolean(props.code),
  })

  const claimMutation = useMutation({
    mutationFn: () => claimRedPacket(props.code ?? ''),
    onSuccess: async (claim) => {
      if (claim.already_claimed) {
        toast.info(t('You have already claimed this red packet'))
      } else {
        toast.success(
          t('Claimed {{quota}} from red packet!', {
            quota: formatQuotaWithCurrency(claim.quota_awarded),
          })
        )
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['red-packets'] }),
        queryClient.invalidateQueries({ queryKey: ['red-packet', props.code] }),
      ])
      await props.onClaimed()
    },
    onError: (error) => {
      handleServerError(error, t('Failed to claim red packet'))
    },
  })

  const packet = detailQuery.data
  const claims = useMemo(() => packet?.claims ?? [], [packet?.claims])
  const maxAwarded = useMemo(() => {
    if (!packet || packet.remaining_count > 0 || claims.length === 0) {
      return 0
    }
    return claims.reduce(
      (maxVal, item) => Math.max(maxVal, item.quota_awarded),
      0
    )
  }, [packet, claims])

  const shareUrl =
    typeof window !== 'undefined' && props.code
      ? `${window.location.origin}/wallet?red_packet=${encodeURIComponent(props.code)}`
      : ''

  const senderName =
    packet?.sender_display_name || packet?.sender_username || t('User')
  const isAdmin = (currentUser?.role ?? 0) >= 10
  const effectiveStatus = packet ? getEffectiveRedPacketStatus(packet) : null
  const canCancel = Boolean(
    packet &&
      effectiveStatus === 'active' &&
      packet.remaining_quota > 0 &&
      (isAdmin || currentUser?.id === packet.sender_id)
  )

  const renderClaimAction = () => {
    if (!packet) return null
    if (packet.my_claim) {
      return (
        <div className='mt-2 space-y-1'>
          <p className='text-muted-foreground text-xs'>{t('You received')}</p>
          <p className='font-mono text-2xl font-bold tabular-nums'>
            {formatQuotaWithCurrency(packet.my_claim.quota_awarded)}
          </p>
          {effectiveStatus === 'cancelled' && (
            <Badge variant='destructive' className='mt-1'>
              {t('Cancelled · Remaining balance refunded')}
            </Badge>
          )}
        </div>
      )
    }
    if (effectiveStatus === 'cancelled') {
      return (
        <Badge variant='destructive' className='mt-2'>
          {t('Cancelled · Refunded {{quota}}', {
            quota: formatQuotaWithCurrency(packet.refunded_quota ?? 0),
          })}
        </Badge>
      )
    }
    if (effectiveStatus === 'active') {
      return (
        <Button
          className='mt-2'
          disabled={claimMutation.isPending}
          onClick={() => claimMutation.mutate()}
        >
          {claimMutation.isPending ? (
            <Loader2 className='size-4 animate-spin' />
          ) : (
            <Gift className='size-4' />
          )}
          {claimMutation.isPending ? t('Claiming...') : t('Open Red Packet')}
        </Button>
      )
    }
    return (
      <Badge variant='secondary' className='mt-2'>
        {t('All shares claimed')}
      </Badge>
    )
  }

  const renderBody = () => {
    if (detailQuery.isLoading) {
      return <LoadingState message={t('Loading...')} />
    }
    if (detailQuery.isError || !packet) {
      return (
        <ErrorState
          description={t('Red packet not found or failed to load')}
          onRetry={() => void detailQuery.refetch()}
        />
      )
    }
    return (
      <div className='space-y-4'>
        <div className='bg-muted/40 flex flex-col items-center gap-2 rounded-xl border p-4 text-center'>
          <UserAvatar
            avatar={packet.sender_avatar}
            name={packet.sender_username || senderName}
            alt={senderName}
            className='size-12 rounded-xl text-base'
            imageClassName='rounded-xl'
            fallbackClassName='rounded-xl'
          />
          <div className='space-y-1'>
            <div className='flex flex-wrap items-center justify-center gap-2'>
              <span className='text-sm font-semibold'>{senderName}</span>
              <Badge variant='secondary'>
                {packet.type === 'fixed'
                  ? t('Equal Split')
                  : t('Lucky Random')}
              </Badge>
            </div>
            <p className='text-muted-foreground text-xs'>
              {packet.greeting || t('Best wishes and good luck!')}
            </p>
          </div>

          {renderClaimAction()}
        </div>

        <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
          <span>
            {t('Claimed {{claimed}} / {{total}} shares', {
              claimed: packet.claim_count,
              total: packet.total_count,
            })}
            {' · '}
            {t('Total {{total}}', {
              total: formatQuotaWithCurrency(packet.total_quota),
            })}
          </span>
          {shareUrl && (
            <div className='flex items-center gap-1'>
              <span>{t('Copy share link')}</span>
              <CopyButton
                value={shareUrl}
                size='sm'
                tooltip={t('Copy share link')}
              />
            </div>
          )}
        </div>

        <div className='max-h-64 space-y-2 overflow-y-auto pr-1'>
          {claims.length === 0 ? (
            <p className='text-muted-foreground py-6 text-center text-sm'>
              {t('No one has claimed this red packet yet.')}
            </p>
          ) : (
            claims.map((item) => {
              const claimerName =
                item.display_name || item.username || t('User')
              const isBestLuck =
                packet.type === 'random' &&
                packet.remaining_count === 0 &&
                maxAwarded > 0 &&
                item.quota_awarded === maxAwarded
              return (
                <div
                  key={item.id}
                  className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'
                >
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <UserAvatar
                      avatar={item.avatar}
                      name={item.username || claimerName}
                      alt={claimerName}
                      className='size-8'
                      fallbackClassName='text-xs'
                    />
                    <div className='min-w-0'>
                      <div className='flex items-center gap-1.5'>
                        <span className='truncate text-sm font-medium'>
                          {claimerName}
                        </span>
                        {isBestLuck && (
                          <Badge
                            variant='default'
                            className='gap-1 text-[10px]'
                          >
                            <Crown className='size-3' />
                            {t('Luckiest')}
                          </Badge>
                        )}
                      </div>
                      <p className='text-muted-foreground text-xs'>
                        {formatDateTimeObject(new Date(item.created_at * 1000))}
                      </p>
                    </div>
                  </div>
                  <span className='shrink-0 font-mono text-sm font-semibold tabular-nums'>
                    {formatQuotaWithCurrency(item.quota_awarded)}
                  </span>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      <Dialog
        open={Boolean(props.code)}
        onOpenChange={props.onOpenChange}
        title={t('Red Packet Details')}
        contentClassName='sm:max-w-lg'
        footer={
          <div className='flex flex-wrap items-center justify-end gap-2'>
            {canCancel && (
              <Button
                type='button'
                variant='destructive'
                onClick={() => setCancelOpen(true)}
              >
                <RotateCcw className='size-4' />
                {t('Cancel & Refund')}
              </Button>
            )}
            <Button
              variant='outline'
              onClick={() => props.onOpenChange(false)}
            >
              {t('Close')}
            </Button>
          </div>
        }
      >
        {renderBody()}
      </Dialog>

      <CancelRedPacketDialog
        packet={cancelOpen && packet ? packet : null}
        isAdmin={isAdmin}
        mode='self'
        onOpenChange={setCancelOpen}
        onCancelled={async () => {
          await props.onClaimed()
        }}
      />
    </>
  )
}
