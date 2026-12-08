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
import i18n from '@/i18n/config'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

/**
 * 资金台账金额均为真实人民币（¥），与站点额度显示货币无关；
 * 使用 ¥ 前缀 + formatNumber（最多 2 位小数）。
 */
export function formatCNY(amount: number): string {
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return `¥${formatNumber(amount, locale)}`
}

/**
 * 按记账类型给金额加方向前缀：收入 +、支出 −、调整按原值（含符号）。
 */
export function formatFundEntryAmount(
  amount: number,
  direction: 1 | -1 | 0
): string {
  if (direction === 1) return `+${formatCNY(amount)}`
  if (direction === -1) return `−${formatCNY(amount)}`
  return formatCNY(amount)
}
