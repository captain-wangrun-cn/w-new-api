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
import { render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'

import { buildUserLeaderboardTrendSpec } from '@/features/dashboard/lib/leaderboard'
import type {
  UserLeaderboardEntry,
  UserLeaderboardSelf,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import en from '@/i18n/locales/en.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import zh from '@/i18n/locales/zh.json'

import { LeaderboardList } from '../leaderboard-list'
import { LeaderboardMyRankBar } from '../leaderboard-my-rank-bar'
import { LeaderboardPodium } from '../leaderboard-podium'

const entry: UserLeaderboardEntry = {
  rank: 1,
  display_name: 'Alice',
  is_new: false,
  is_anonymous: false,
  is_self: true,
  total_tokens: 1_000_000,
  total_quota: 500_000,
  invite_quota: 0,
  invite_count: 0,
  request_count: 1,
  share: 100,
  growth_pct: 0,
}
const me: UserLeaderboardSelf = {
  ...entry,
  beat_percent: 100,
  next_rank: 0,
  tokens_to_next: 0,
  quota_to_next: 0,
  invite_to_next: 0,
  best_day_value: 0,
  best_day_ts: 0,
  active_days: 0,
  streak_days: 0,
  visibility: 'public',
  is_ranked: true,
}

describe('leaderboard localization and public ranking', () => {
  it('Chinese resources translate the podium tier and my ranking without English fallback', async () => {
    const i18n = createInstance()
    await i18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { en, zhCN: zh, zhTW },
      nsSeparator: false,
    })
    render(
      <I18nextProvider i18n={i18n}>
        <LeaderboardPodium entries={[entry]} metric='tokens' />
        <LeaderboardMyRankBar me={me} totalParticipants={2} metric='tokens' />
      </I18nextProvider>
    )
    expect(screen.getByText('我的排名')).toBeInTheDocument()
    expect(screen.getAllByText('黄金')).toHaveLength(2)
    expect(i18n.t('Leaderboard')).toBe('排行榜')
    expect(i18n.t('Top {{count}} Leaderboard', { count: 50 })).not.toContain(
      '{{count}}'
    )
  })

  it.each(['zhCN', 'zhTW', 'en', 'fr', 'ru', 'ja', 'vi', 'invalid_language'])(
    'trend dates use the selected locale without raw English server labels (%s)',
    (language) => {
      const spec = buildUserLeaderboardTrendSpec(
        {
          points: [
            {
              ts: '2026-12-06T12:00:00Z',
              label: 'Dec 6',
              rank: 1,
              display_name: '#1 Alice',
              tokens: 100,
              quota: 50,
            },
          ],
          users: ['#1 Alice'],
          buckets: 1,
        },
        100,
        (key) => key,
        { locale: toIntlLocale(language), period: 'week', metric: 'tokens' }
      )
      expect(spec?.data[0].values[0].Time).toBe(
        new Intl.DateTimeFormat(toIntlLocale(language), {
          month: 'short',
          day: 'numeric',
        }).format(new Date('2026-12-06T12:00:00Z'))
      )
    }
  )

  it('day trend dates keep the hourly label', () => {
    const spec = buildUserLeaderboardTrendSpec(
      {
        points: [
          {
            ts: '2026-12-06T12:00:00Z',
            label: '12:00',
            rank: 1,
            display_name: '#1 Alice',
            tokens: 100,
            quota: 50,
          },
        ],
        users: ['#1 Alice'],
        buckets: 1,
      },
      100,
      (key) => key,
      { locale: toIntlLocale('zhCN'), period: 'day', metric: 'tokens' }
    )
    expect(spec?.data[0].values[0].Time).toMatch(/^\d{2}:\d{2}$/)
  })

  it('amount metric plots and labels the quota value instead of tokens', () => {
    const spec = buildUserLeaderboardTrendSpec(
      {
        points: [
          {
            ts: '2026-12-06T12:00:00Z',
            label: 'Dec 6',
            rank: 1,
            display_name: '#1 Alice',
            tokens: 1_000_000,
            quota: 500_000,
          },
        ],
        users: ['#1 Alice'],
        buckets: 1,
      },
      500_000,
      (key) => key,
      { locale: 'en', period: 'week', metric: 'amount' }
    )
    expect(spec?.data[0].values[0].Value).toBe(500_000)
    expect(spec?.title.text).toBe('Top Users Amount Trend')
  })

  it('amount metric renders quota amounts for podium and list rows', () => {
    const second = {
      ...entry,
      rank: 2,
      display_name: 'Bob',
      total_quota: 250_000,
    }
    const rows = [
      entry,
      second,
      { ...entry, rank: 3, display_name: 'Carol' },
      { ...entry, rank: 4, display_name: 'Dave' },
    ]
    render(
      <>
        <LeaderboardPodium entries={rows} metric='amount' />
        <LeaderboardList entries={rows} metric='amount' />
      </>
    )
    expect(screen.getAllByText('Amount').length).toBeGreaterThan(0)
    expect(screen.queryByText('tokens')).not.toBeInTheDocument()
    expect(screen.getByText('Ranked by Amount Spent')).toBeInTheDocument()
    expect(screen.getByText('Dave')).toBeInTheDocument()
  })

  it('invite metric renders referral income for podium and list rows', () => {
    const inviter = {
      ...entry,
      display_name: 'Referrer',
      total_tokens: 0,
      invite_quota: 12_000,
      invite_count: 3,
    }
    const rows = [
      inviter,
      { ...inviter, rank: 2, display_name: 'Second', invite_quota: 8_000 },
      { ...inviter, rank: 3, display_name: 'Third', invite_quota: 5_000 },
      { ...inviter, rank: 4, display_name: 'Fourth', invite_quota: 1_000 },
    ]
    render(
      <>
        <LeaderboardPodium entries={rows} metric='invite' />
        <LeaderboardList entries={rows} metric='invite' />
      </>
    )
    expect(screen.getByText('Ranked by Referral Income')).toBeInTheDocument()
    expect(screen.getByText('Fourth')).toBeInTheDocument()
    expect(screen.getAllByText('Referral Income').length).toBeGreaterThan(0)
  })

  it('invite metric reports lifetime-to-next instead of tokens', () => {
    render(
      <LeaderboardMyRankBar
        me={{
          ...me,
          rank: 2,
          invite_quota: 8_000,
          invite_to_next: 4_001,
          next_rank: 1,
        }}
        totalParticipants={2}
        metric='invite'
      />
    )
    expect(screen.getByText(/more to overtake #1/)).toBeInTheDocument()
  })

  it('my rank bar shows long-tail self-competition stats', () => {
    render(
      <LeaderboardMyRankBar
        me={{ ...me, streak_days: 5, active_days: 12, best_day_value: 800_000 }}
        totalParticipants={10}
        metric='tokens'
      />
    )
    expect(screen.getByText('5-day streak')).toBeInTheDocument()
    expect(screen.getByText('12 active days')).toBeInTheDocument()
    expect(screen.getByText(/Personal best: .* in a day/)).toBeInTheDocument()
  })

  it('unranked users see the API usage hint without a privacy setting action', () => {
    render(
      <LeaderboardMyRankBar
        me={{ ...me, is_ranked: false, rank: 0 }}
        totalParticipants={0}
        metric='tokens'
      />
    )
    expect(
      screen.getByText('Make API calls to enter the leaderboard in this period')
    ).toBeInTheDocument()
    expect(screen.queryByText('Privacy Settings')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
