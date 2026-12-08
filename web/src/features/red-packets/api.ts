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
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type RedPacketType = 'random' | 'fixed'
export type RedPacketStatus = 'active' | 'completed' | 'cancelled'

export type RedPacketClaim = {
  id: number
  red_packet_id: number
  user_id: number
  quota_awarded: number
  created_at: number
  username: string
  display_name: string
  avatar: string
  already_claimed?: boolean
}

export type RedPacket = {
  id: number
  code: string
  sender_id: number
  packet_date: string
  type: RedPacketType
  status?: RedPacketStatus
  greeting: string
  total_quota: number
  remaining_quota: number
  refunded_quota?: number
  total_count: number
  remaining_count: number
  claim_count: number
  cancelled_by?: number
  cancelled_at?: number
  created_at: number
  sender_username: string
  sender_display_name: string
  sender_avatar: string
  my_claim?: RedPacketClaim
  claims?: RedPacketClaim[]
}

export type RedPacketStatusSummary = {
  enabled: boolean
  min_amount: number
  min_quota: number
  max_amount: number
  max_quota: number
  daily_limit: number
  max_count: number
  today_issued_count: number
  remaining_today: number
  can_issue_today: boolean
  today_date: string
}

export type RedPacketSubscriptionSummary = {
  subscribed: boolean
  has_email: boolean
  email: string
}

export type RedPacketListResponse = {
  items: RedPacket[]
  total: number
  page: number
  page_size: number
  status: RedPacketStatusSummary
  subscription?: RedPacketSubscriptionSummary
}

export type CreateRedPacketInput = {
  total_quota: number
  total_count: number
  type: RedPacketType
  greeting: string
}

export function getEffectiveRedPacketStatus(
  packet: RedPacket
): RedPacketStatus {
  if (packet.status === 'cancelled') {
    return 'cancelled'
  }
  if (packet.status === 'completed' || packet.remaining_count <= 0) {
    return 'completed'
  }
  return 'active'
}

export async function getRedPackets(
  page = 1
): Promise<RedPacketListResponse> {
  const response = await api.get('/api/user/red-packets', {
    params: { p: page, page_size: 10 },
  })
  return requireServerSuccess(response.data).data
}

export async function getRedPacketDetail(code: string): Promise<RedPacket> {
  const response = await api.get(
    `/api/user/red-packets/${encodeURIComponent(code)}`
  )
  return requireServerSuccess(response.data).data
}

export async function createRedPacket(
  input: CreateRedPacketInput
): Promise<RedPacket> {
  const response = await api.post('/api/user/red-packets', input)
  return requireServerSuccess(response.data).data
}

export async function claimRedPacket(code: string): Promise<RedPacketClaim> {
  const response = await api.post(
    `/api/user/red-packets/${encodeURIComponent(code)}/claim`
  )
  return requireServerSuccess(response.data).data
}

export async function cancelRedPacket(
  code: string,
  releaseDailySlot = false
): Promise<RedPacket> {
  const response = await api.post(
    `/api/user/red-packets/${encodeURIComponent(code)}/cancel`,
    { release_daily_slot: releaseDailySlot }
  )
  return requireServerSuccess(response.data).data
}

export async function updateRedPacketSubscription(
  subscribed: boolean
): Promise<RedPacketSubscriptionSummary> {
  const response = await api.put('/api/user/red-packets/subscription', {
    subscribed,
  })
  return requireServerSuccess(response.data).data
}

export async function adminListRedPackets(params: {
  page?: number
  pageSize?: number
  status?: string
  keyword?: string
}): Promise<RedPacketListResponse> {
  const response = await api.get('/api/red-packet', {
    params: {
      p: params.page ?? 1,
      page_size: params.pageSize ?? 10,
      status: params.status || undefined,
      keyword: params.keyword?.trim() || undefined,
    },
  })
  return requireServerSuccess(response.data).data
}

export async function adminCancelRedPacket(
  id: number,
  releaseDailySlot = false
): Promise<RedPacket> {
  const response = await api.post(`/api/red-packet/${id}/cancel`, {
    release_daily_slot: releaseDailySlot,
  })
  return requireServerSuccess(response.data).data
}

export async function adminDeleteRedPacket(id: number): Promise<void> {
  const response = await api.delete(`/api/red-packet/${id}`)
  requireServerSuccess(response.data)
}

export async function testRedPacketWebhook(): Promise<{ message?: string }> {
  const response = await api.post('/api/option/red_packet/test_webhook')
  return requireServerSuccess(response.data)
}
