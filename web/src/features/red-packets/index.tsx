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
import { Bell, Gift, Loader2, RotateCcw, Send, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { UserAvatar } from '@/components/user-avatar'
import { useStatus } from '@/hooks/use-status'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { formatDateTimeObject } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

import {
  claimRedPacket,
  getEffectiveRedPacketStatus,
  getRedPackets,
  updateRedPacketSubscription,
  type RedPacket,
} from './api'
import { CancelRedPacketDialog } from './components/cancel-dialog'
import { RedPacketDetailDialog } from './components/detail-dialog'
import { RedPacketManagementDialog } from './components/manage-dialog'
import { SendRedPacketDialog } from './components/send-dialog'

interface RedPacketPanelProps {
  userQuota?: number
  initialCode?: string
  onBalanceChange?: () => Promise<void>
}

export function RedPacketPanel(props: RedPacketPanelProps) {
  const { t } = useTranslation()
  const { status: siteStatus } = useStatus()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const [page, setPage] = useState(1)
  const [sendOpen, setSendOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<RedPacket | null>(null)
  const [selectedCode, setSelectedCode] = useState<string | null | undefined>(
    undefined
  )
  const [claimingCode, setClaimingCode] = useState<string | null>(null)

  const isAdmin = (currentUser?.role ?? 0) >= 10

  const detailCode =
    selectedCode === undefined ? props.initialCode || null : selectedCode

  const redPacketEnabled = siteStatus?.red_packet_enabled !== false

  const packetsQuery = useQuery({
    queryKey: ['red-packets', page],
    queryFn: () => getRedPackets(page),
    enabled: redPacketEnabled,
  })

  const claimMutation = useMutation({
    mutationFn: (code: string) => {
      setClaimingCode(code)
      return claimRedPacket(code)
    },
    onSuccess: async (claim, code) => {
      setClaimingCode(null)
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
        queryClient.invalidateQueries({ queryKey: ['red-packet', code] }),
      ])
      setSelectedCode(code)
      if (props.onBalanceChange) {
        await props.onBalanceChange()
      }
    },
    onError: (error) => {
      setClaimingCode(null)
      handleServerError(error, t('Failed to claim red packet'))
    },
  })

  const subscribeMutation = useMutation({
    mutationFn: (nextSubscribed: boolean) =>
      updateRedPacketSubscription(nextSubscribed),
    onSuccess: async (updatedSub) => {
      toast.success(
        updatedSub.subscribed
          ? t('Subscribed to red packet email alerts')
          : t('Unsubscribed from red packet email alerts')
      )
      await queryClient.invalidateQueries({ queryKey: ['red-packets'] })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to update email subscription'))
    },
  })

  if (!redPacketEnabled) {
    return null
  }

  const data = packetsQuery.data
  const packetStatus = data?.status
  const subscription = data?.subscription
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const featureEnabled = packetStatus ? packetStatus.enabled : true

  if (packetStatus && !featureEnabled && items.length === 0) {
    return null
  }

  const renderCardActions = (packet: RedPacket, isClaimingThis: boolean) => {
    const effectiveStatus = getEffectiveRedPacketStatus(packet)
    const canCancel =
      effectiveStatus === 'active' &&
      packet.remaining_quota > 0 &&
      (isAdmin || currentUser?.id === packet.sender_id)

    if (effectiveStatus === 'cancelled') {
      return (
        <Button
          variant='outline'
          size='sm'
          onClick={() => setSelectedCode(packet.code)}
        >
          {t('Cancelled · View')}
        </Button>
      )
    }

    if (packet.my_claim) {
      return (
        <>
          {canCancel && (
            <Button
              variant='outline'
              size='sm'
              onClick={() => setCancelTarget(packet)}
            >
              <RotateCcw className='size-3.5' />
              {t('Cancel & Refund')}
            </Button>
          )}
          <Button
            variant='outline'
            size='sm'
            onClick={() => setSelectedCode(packet.code)}
          >
            {t('Claimed {{quota}}', {
              quota: formatQuotaWithCurrency(packet.my_claim.quota_awarded),
            })}
          </Button>
        </>
      )
    }
    if (effectiveStatus === 'completed') {
      return (
        <Button
          variant='outline'
          size='sm'
          onClick={() => setSelectedCode(packet.code)}
        >
          {t('All claimed · View')}
        </Button>
      )
    }
    return (
      <>
        {canCancel && (
          <Button
            variant='outline'
            size='sm'
            onClick={() => setCancelTarget(packet)}
          >
            <RotateCcw className='size-3.5' />
            {t('Cancel & Refund')}
          </Button>
        )}
        <Button
          variant='outline'
          size='sm'
          onClick={() => setSelectedCode(packet.code)}
        >
          {t('Details')}
        </Button>
        <Button
          size='sm'
          disabled={claimMutation.isPending}
          onClick={() => claimMutation.mutate(packet.code)}
        >
          {isClaimingThis ? (
            <Loader2 className='size-4 animate-spin' />
          ) : (
            <Gift className='size-4' />
          )}
          {isClaimingThis ? t('Claiming...') : t('Claim')}
        </Button>
      </>
    )
  }

  const renderCard = (packet: RedPacket) => {
    const senderName =
      packet.sender_display_name || packet.sender_username || t('User')
    const isClaimingThis =
      claimMutation.isPending && claimingCode === packet.code
    const effectiveStatus = getEffectiveRedPacketStatus(packet)
    const shareUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}/wallet?red_packet=${encodeURIComponent(packet.code)}`
        : ''

    return (
      <article
        key={packet.id}
        className='bg-card flex min-w-0 flex-col justify-between gap-3 rounded-xl border p-4'
      >
        <div className='flex items-start justify-between gap-3'>
          <div className='flex min-w-0 items-center gap-2.5'>
            <UserAvatar
              avatar={packet.sender_avatar}
              name={packet.sender_username || senderName}
              alt={senderName}
              className='size-9 rounded-xl'
              imageClassName='rounded-xl'
              fallbackClassName='rounded-xl text-xs'
            />
            <div className='min-w-0'>
              <div className='flex flex-wrap items-center gap-1.5'>
                <span className='truncate text-sm font-semibold'>
                  {senderName}
                </span>
                <Badge variant='secondary' className='text-[11px]'>
                  {packet.type === 'fixed'
                    ? t('Equal Split')
                    : t('Lucky Random')}
                </Badge>
                {effectiveStatus === 'cancelled' && (
                  <Badge variant='destructive' className='text-[11px]'>
                    {t('Cancelled & Refunded')}
                  </Badge>
                )}
              </div>
              <p className='text-muted-foreground truncate text-xs'>
                {packet.greeting || t('Best wishes and good luck!')}
              </p>
            </div>
          </div>

          <div className='shrink-0 text-right'>
            <div className='font-mono text-base font-semibold tabular-nums'>
              {formatQuotaWithCurrency(packet.total_quota)}
            </div>
            <div className='text-muted-foreground text-xs'>
              {effectiveStatus === 'cancelled'
                ? t('Refunded {{quota}}', {
                    quota: formatQuotaWithCurrency(packet.refunded_quota ?? 0),
                  })
                : t('{{claimed}} / {{total}} claimed', {
                    claimed: packet.claim_count,
                    total: packet.total_count,
                  })}
            </div>
          </div>
        </div>

        <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
          <span className='text-muted-foreground text-xs'>
            {formatDateTimeObject(new Date(packet.created_at * 1000))}
          </span>

          <div className='flex flex-wrap items-center gap-1.5'>
            {shareUrl && (
              <CopyButton
                value={shareUrl}
                size='sm'
                tooltip={t('Copy share link')}
              />
            )}
            {renderCardActions(packet, isClaimingThis)}
          </div>
        </div>
      </article>
    )
  }

  const renderContent = () => {
    if (packetsQuery.isLoading) {
      return <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
    }
    if (packetsQuery.isError) {
      return (
        <ErrorState
          description={t('Failed to load red packets')}
          onRetry={() => void packetsQuery.refetch()}
        />
      )
    }
    if (items.length === 0) {
      return (
        <EmptyState
          title={t('No red packets yet')}
          description={t('Be the first to send a balance red packet today.')}
        />
      )
    }
    return (
      <div className='grid gap-4 md:grid-cols-2'>{items.map(renderCard)}</div>
    )
  }

  return (
    <Card>
      <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <CardTitle className='flex items-center gap-2'>
              <Gift className='size-5' />
              {t('Balance Red Packet')}
            </CardTitle>
            {packetStatus && (
              <Badge
                variant={
                  packetStatus.can_issue_today ? 'default' : 'secondary'
                }
              >
                {t('Today site remaining: {{remaining}} / {{limit}}', {
                  remaining: packetStatus.remaining_today,
                  limit: packetStatus.daily_limit,
                })}
              </Badge>
            )}
          </div>
          <CardDescription>
            {packetStatus
              ? t(
                  'Users can issue up to {{limit}} site-wide red packet per day ({{min}} – {{max}}).',
                  {
                    limit: packetStatus.daily_limit,
                    min: formatQuotaWithCurrency(packetStatus.min_quota),
                    max: formatQuotaWithCurrency(packetStatus.max_quota),
                  }
                )
              : t('Send and claim community balance red packets.')}
          </CardDescription>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          {isAdmin && (
            <Button
              type='button'
              variant='outline'
              onClick={() => setManageOpen(true)}
            >
              <Settings2 className='size-4' />
              {t('Manage Red Packets')}
            </Button>
          )}
          <Button
            type='button'
            disabled={!packetStatus?.can_issue_today}
            onClick={() => setSendOpen(true)}
          >
            <Send className='size-4' />
            {t('Send Red Packet')}
          </Button>
        </div>
      </CardHeader>

      <CardContent className='space-y-4'>
        {subscription && (
          <div className='bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5'>
            <div className='flex min-w-0 items-center gap-2.5'>
              <Bell className='text-muted-foreground size-4 shrink-0' />
              <div className='min-w-0'>
                <Label
                  htmlFor='red-packet-email-subscribe'
                  className='text-sm font-medium'
                >
                  {t('New red packet email alerts')}
                </Label>
                <p className='text-muted-foreground text-xs'>
                  {subscription.has_email ? (
                    t('Notify email: {{email}}', { email: subscription.email })
                  ) : (
                    <>
                      {t('Bind an email in Personal Settings to subscribe')}{' '}
                      <a
                        href='/profile'
                        className='text-primary underline underline-offset-4'
                      >
                        {t('Personal Settings')}
                      </a>
                    </>
                  )}
                </p>
              </div>
            </div>
            <Switch
              id='red-packet-email-subscribe'
              checked={subscription.subscribed}
              disabled={subscribeMutation.isPending}
              onCheckedChange={(checked) => {
                if (checked && !subscription.has_email) {
                  toast.error(
                    t(
                      'Please bind an email address in Personal Settings before subscribing'
                    )
                  )
                  return
                }
                subscribeMutation.mutate(checked)
              }}
            />
          </div>
        )}

        {renderContent()}

        {total > 10 && (
          <div className='flex items-center justify-end gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground text-sm'>
              {page} / {Math.ceil(total / 10)}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page * 10 >= total}
              onClick={() => setPage(page + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </CardContent>

      {packetStatus && (
        <SendRedPacketDialog
          open={sendOpen}
          onOpenChange={setSendOpen}
          minAmount={packetStatus.min_amount}
          minQuota={packetStatus.min_quota}
          maxAmount={packetStatus.max_amount}
          maxQuota={packetStatus.max_quota}
          maxCount={packetStatus.max_count}
          userQuota={props.userQuota}
          onCreated={async (packet) => {
            setSelectedCode(packet.code)
            if (props.onBalanceChange) {
              await props.onBalanceChange()
            }
          }}
        />
      )}

      <RedPacketDetailDialog
        code={detailCode}
        onOpenChange={(open) => {
          if (!open) setSelectedCode(null)
        }}
        onClaimed={async () => {
          if (props.onBalanceChange) {
            await props.onBalanceChange()
          }
        }}
      />

      <CancelRedPacketDialog
        packet={cancelTarget}
        isAdmin={isAdmin}
        mode='self'
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
        onCancelled={async () => {
          if (props.onBalanceChange) {
            await props.onBalanceChange()
          }
        }}
      />

      {isAdmin && (
        <RedPacketManagementDialog
          open={manageOpen}
          onOpenChange={setManageOpen}
          onMutated={props.onBalanceChange}
        />
      )}
    </Card>
  )
}
