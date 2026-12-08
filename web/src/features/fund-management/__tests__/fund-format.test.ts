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
import { describe, expect, test, vi } from 'vitest'

import { formatCNY, formatFundEntryAmount } from '../lib/format'

// The fund ledger formats real CNY amounts; only the i18next singleton is an
// environment boundary here, so pin it to English and keep Intl formatting real.
// vi.mock calls are hoisted above imports by vitest.
vi.mock('@/i18n/config', () => ({
  default: { resolvedLanguage: 'en', language: 'en' },
}))

describe('formatCNY', () => {
  test('renders a yen-prefixed amount with grouping and two decimals', () => {
    expect(formatCNY(12345.5)).toBe('¥12,345.5')
    expect(formatCNY(0)).toBe('¥0')
  })
})

describe('formatFundEntryAmount', () => {
  test('prefixes inflows with plus and outflows with minus', () => {
    expect(formatFundEntryAmount(200, 1)).toBe('+¥200')
    expect(formatFundEntryAmount(350, -1)).toBe('−¥350')
  })

  test('renders adjustments as-is including their sign', () => {
    expect(formatFundEntryAmount(-12.5, 0)).toBe('¥-12.5')
    expect(formatFundEntryAmount(30, 0)).toBe('¥30')
  })
})
