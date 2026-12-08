import type { TFunction } from 'i18next'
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
import { describe, expect, test } from 'vitest'

import { describeDeriveResult } from '../lib/derive-result'

const t = ((key: string, params?: Record<string, unknown>) => {
  let message = key
  for (const [name, value] of Object.entries(params ?? {})) {
    message = message.replaceAll(`{{${name}}}`, String(value))
  }
  return message
}) as unknown as TFunction

describe('describeDeriveResult', () => {
  test('reports updates and kept manual settings', () => {
    expect(describeDeriveResult(t, 12, 3)).toBe(
      'Updated 12 model cost(s) from upstream, kept 3 manual setting(s)'
    )
  })

  test('reports updates without manual settings', () => {
    expect(describeDeriveResult(t, 5, 0)).toBe(
      'Updated 5 model cost(s) from upstream'
    )
  })

  test('explains when only manual settings were kept', () => {
    expect(describeDeriveResult(t, 0, 2)).toBe(
      'No models were updated: 2 manually set model cost(s) kept, none found upstream'
    )
  })

  test('explains when nothing matched upstream', () => {
    expect(describeDeriveResult(t, 0, 0)).toBe(
      'No matching models found upstream; model costs are unchanged'
    )
  })
})
