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
import type { TFunction } from 'i18next'

/**
 * 把上游同步结果转换为面向用户的提示文案；updated=0 时提示未找到可换算的模型。
 */
export function describeDeriveResult(
  t: TFunction,
  updated: number,
  keptManual: number
): string {
  if (updated <= 0) {
    if (keptManual > 0) {
      return t(
        'No models were updated: {{count}} manually set model cost(s) kept, none found upstream',
        { count: keptManual }
      )
    }
    return t('No matching models found upstream; model costs are unchanged')
  }
  if (keptManual > 0) {
    return t(
      'Updated {{count}} model cost(s) from upstream, kept {{kept}} manual setting(s)',
      { count: updated, kept: keptManual }
    )
  }
  return t('Updated {{count}} model cost(s) from upstream', { count: updated })
}
