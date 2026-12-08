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
import { Loader2, RefreshCw, RotateCcw, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { UserAvatar } from '@/components/user-avatar'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { formatDateTimeObject } from '@/lib/time'

import {
  adminDeleteRedPacket,
  adminListRedPackets,
  getEffectiveRedPacketStatus,
  type RedPacket,
} from '../api'
import { CancelRedPacketDialog } from './cancel-dialog'

interface RedPacketManagementDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onMutated?: () => Promise<void> | void
}

export function RedPacketManagementDialog(
  props: RedPacketManagementDialogProps
) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [cancelTarget, setCancelTarget] = useState<RedPacket | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RedPacket | null>(null)

  const listQuery = useQuery({
    queryKey: ['admin-red-packets', page, statusFilter, keyword],
    queryFn: () =>
      adminListRedPackets({
        page,
        pageSize: 10,
        status: statusFilter === 'all' ? '' : statusFilter,
        keyword,
      }),
    enabled: props.open,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => adminDeleteRedPacket(id),
    onSuccess: async () => {
      toast.success(t('Red packet record deleted'))
      setDeleteTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-red-packets'] }),
        queryClient.invalidateQueries({ queryKey: ['red-packets'] }),
      ])
      if (props.onMutated) {
        await props.onMutated()
      }
    },
    onError: (error) => {
      handleServerError(error, t('Failed to delete red packet record'))
    },
  })

  const data = listQuery.data
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const packetStatus = data?.status

  const renderStatusBadge = (packet: RedPacket) => {
    const effective = getEffectiveRedPacketStatus(packet)
    if (effective === 'cancelled') {
      return <Badge variant='destructive'>{t('Cancelled & Refunded')}</Badge>
    }
    if (effective === 'completed') {
      return <Badge variant='secondary'>{t('Completed')}</Badge>
    }
    return <Badge variant='default'>{t('Active')}</Badge>
  }

  const renderListBody = () => {
    if (listQuery.isLoading) {
      return <LoadingState message={t('Loading...')} />
    }
    if (listQuery.isError) {
      return (
        <ErrorState
          description={t('Failed to load red packets')}
          onRetry={() => void listQuery.refetch()}
        />
      )
    }
    if (items.length === 0) {
      return (
        <EmptyState
          title={t('No matching red packets')}
          description={t(
            'Try clearing filters or wait for users to send a red packet.'
          )}
        />
      )
    }
    return (
      <div className='max-h-[420px] space-y-2.5 overflow-y-auto pr-1'>
        {items.map((packet) => {
          const senderName =
            packet.sender_display_name || packet.sender_username || t('User')
          const effectiveStatus = getEffectiveRedPacketStatus(packet)
          return (
            <div
              key={packet.id}
              className='bg-card flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between'
            >
              <div className='flex min-w-0 items-start gap-2.5'>
                <UserAvatar
                  avatar={packet.sender_avatar}
                  name={packet.sender_username || senderName}
                  alt={senderName}
                  className='size-9 rounded-lg'
                  imageClassName='rounded-lg'
                  fallbackClassName='rounded-lg text-xs'
                />
                <div className='min-w-0 space-y-1'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <span className='truncate text-sm font-semibold'>
                      {senderName}
                    </span>
                    <Badge variant='outline' className='text-[11px]'>
                      {packet.type === 'fixed'
                        ? t('Equal Split')
                        : t('Lucky Random')}
                    </Badge>
                    {renderStatusBadge(packet)}
                  </div>
                  <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-xs'>
                    <span className='font-mono'>
                      {t('Total {{total}}', {
                        total: formatQuotaWithCurrency(packet.total_quota),
                      })}
                    </span>
                    <span>
                      {t('{{claimed}} / {{total}} claimed', {
                        claimed: packet.claim_count,
                        total: packet.total_count,
                      })}
                    </span>
                    {effectiveStatus === 'active' && (
                      <span className='text-foreground font-mono'>
                        {t('Remaining {{remaining}}', {
                          remaining: formatQuotaWithCurrency(
                            packet.remaining_quota
                          ),
                        })}
                      </span>
                    )}
                    {effectiveStatus === 'cancelled' && (
                      <span className='font-mono'>
                        {t('Refunded {{quota}}', {
                          quota: formatQuotaWithCurrency(
                            packet.refunded_quota ?? 0
                          ),
                        })}
                      </span>
                    )}
                    <span>
                      {formatDateTimeObject(new Date(packet.created_at * 1000))}
                    </span>
                  </div>
                </div>
              </div>

              <div className='flex shrink-0 items-center justify-end gap-2'>
                {effectiveStatus === 'active' ? (
                  <Button
                    type='button'
                    variant='destructive'
                    size='sm'
                    onClick={() => setCancelTarget(packet)}
                  >
                    <RotateCcw className='size-3.5' />
                    {t('Cancel & Refund')}
                  </Button>
                ) : (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => setDeleteTarget(packet)}
                  >
                    <Trash2 className='size-3.5' />
                    {t('Delete')}
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        title={t('Red Packet Management')}
        description={t(
          'Inspect all red packets, cancel and refund remaining balances, or clean up finished records.'
        )}
        contentClassName='sm:max-w-3xl'
        footer={
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Close')}
          </Button>
        }
      >
        <div className='space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-1 flex-wrap items-center gap-2'>
              <Select
                items={[
                  { value: 'all', label: t('All statuses') },
                  { value: 'active', label: t('Active') },
                  { value: 'completed', label: t('Completed') },
                  { value: 'cancelled', label: t('Cancelled & Refunded') },
                ]}
                value={statusFilter}
                onValueChange={(value) => {
                  if (value) {
                    setStatusFilter(value)
                    setPage(1)
                  }
                }}
              >
                <SelectTrigger className='w-36'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value='all'>{t('All statuses')}</SelectItem>
                    <SelectItem value='active'>{t('Active')}</SelectItem>
                    <SelectItem value='completed'>{t('Completed')}</SelectItem>
                    <SelectItem value='cancelled'>
                      {t('Cancelled & Refunded')}
                    </SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>

              <form
                className='flex min-w-[200px] flex-1 items-center gap-1.5'
                onSubmit={(e) => {
                  e.preventDefault()
                  setKeyword(searchInput)
                  setPage(1)
                }}
              >
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('Search sender, greeting, or code...')}
                />
                <Button type='submit' variant='outline' size='icon'>
                  <Search className='size-4' />
                </Button>
              </form>
            </div>

            <div className='flex items-center gap-2'>
              {packetStatus && (
                <Badge variant='secondary'>
                  {t('Today site remaining: {{remaining}} / {{limit}}', {
                    remaining: packetStatus.remaining_today,
                    limit: packetStatus.daily_limit,
                  })}
                </Badge>
              )}
              <Button
                type='button'
                variant='outline'
                size='icon'
                onClick={() => void listQuery.refetch()}
                disabled={listQuery.isFetching}
              >
                <RefreshCw
                  className={
                    listQuery.isFetching ? 'size-4 animate-spin' : 'size-4'
                  }
                />
              </Button>
            </div>
          </div>

          {renderListBody()}

          {total > 10 && (
            <div className='flex items-center justify-end gap-2'>
              <Button
                type='button'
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
                type='button'
                variant='outline'
                size='sm'
                disabled={page * 10 >= total}
                onClick={() => setPage(page + 1)}
              >
                {t('Next')}
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      <CancelRedPacketDialog
        packet={cancelTarget}
        isAdmin
        mode='admin'
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
        onCancelled={async () => {
          if (props.onMutated) {
            await props.onMutated()
          }
        }}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) {
            setDeleteTarget(null)
          }
        }}
        title={t('Delete Red Packet Record')}
        description={t(
          'This removes the red packet and its claim logs from the list. Existing user balances are unaffected.'
        )}
        contentClassName='sm:max-w-md'
        footer={
          <div className='flex justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              disabled={deleteMutation.isPending}
              onClick={() => setDeleteTarget(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              variant='destructive'
              disabled={deleteMutation.isPending || !deleteTarget}
              onClick={() => {
                if (deleteTarget) {
                  deleteMutation.mutate(deleteTarget.id)
                }
              }}
            >
              {deleteMutation.isPending ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Trash2 className='size-4' />
              )}
              {deleteMutation.isPending ? t('Deleting...') : t('Confirm Delete')}
            </Button>
          </div>
        }
      >
        <p className='text-muted-foreground text-sm'>
          {t('Are you sure you want to delete this red packet record?')}
        </p>
      </Dialog>
    </>
  )
}
