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

export type LotteryPrize = {
  id: number
  name: string
  quota: number
  quantity: number
  remaining: number
  probability: number
}
export type LotteryDraw = {
  id: number
  lottery_id: number
  user_id: number
  prize_name: string
  quota_awarded: number
  quota_charged: number
  created_at: number
  already_drawn?: boolean
}
export type LotteryUserRule = {
  user_id: number
  forced_prize_id: number
  excluded_prize_ids: number[]
}
export type Lottery = {
  id: number
  name: string
  description: string
  starts_at: number
  ends_at: number
  enabled: boolean
  guaranteed_win?: boolean
  ticket_quota: number
  min_used_quota?: number
  used_quota_window_seconds?: number
  min_recent_used_quota?: number
  recent_used_quota_window_seconds?: number
  bypass_usage_for_new_users?: boolean
  draw_count: number
  prizes: LotteryPrize[]
  result?: LotteryDraw
  user_rules?: LotteryUserRule[]
  draw_available?: boolean
  user_used_quota?: number
  user_recent_used_quota?: number
  usage_bypassed?: boolean
}
export type LotteryInput = Pick<
  Lottery,
  | 'name'
  | 'description'
  | 'starts_at'
  | 'ends_at'
  | 'enabled'
  | 'guaranteed_win'
  | 'ticket_quota'
  | 'min_used_quota'
  | 'used_quota_window_seconds'
  | 'min_recent_used_quota'
  | 'recent_used_quota_window_seconds'
  | 'bypass_usage_for_new_users'
> & {
  prizes: Pick<LotteryPrize, 'name' | 'quota' | 'quantity' | 'probability'>[]
}
export type LotteryPage<T> = { items: T[]; total: number }

export async function getLotteries(
  admin = false,
  page = 1
): Promise<LotteryPage<Lottery>> {
  const response = await api.get(
    admin ? '/api/lottery' : '/api/user/lotteries',
    {
      params: { p: page, page_size: 20 },
    }
  )
  return requireServerSuccess(response.data).data
}
export async function createLottery(input: LotteryInput): Promise<Lottery> {
  return requireServerSuccess((await api.post('/api/lottery', input)).data).data
}
export async function setLotteryEnabled(
  id: number,
  enabled: boolean
): Promise<void> {
  requireServerSuccess(
    (await api.patch(`/api/lottery/${id}`, { enabled })).data
  )
}
export async function saveLotteryUserRules(
  id: number,
  rules: LotteryUserRule[]
): Promise<void> {
  requireServerSuccess(
    (await api.put(`/api/lottery/${id}/user-rules`, { user_rules: rules })).data
  )
}
export async function drawLottery(id: number): Promise<LotteryDraw> {
  return requireServerSuccess(
    (await api.post(`/api/user/lotteries/${id}/draw`)).data
  ).data
}
export async function getLotteryDraws(
  id: number,
  page = 1
): Promise<LotteryPage<LotteryDraw>> {
  return requireServerSuccess(
    (
      await api.get(`/api/lottery/${id}/draws`, {
        params: { p: page, page_size: 20 },
      })
    ).data
  ).data
}
