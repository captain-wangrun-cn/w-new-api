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
import type { UpstreamQuotaProvider } from '../types'

export const UPSTREAM_QUOTA_MODEL_NAMES = {
  codex: 'GPT',
  'claude-gpt': 'Claude / GPT',
  gemini: 'Gemini',
  'gemini-argon': 'Gemini 4 Argon',
  xai: 'Grok',
  other: 'Other models',
} as const

export type UpstreamQuotaModelType = keyof typeof UPSTREAM_QUOTA_MODEL_NAMES

export type UpstreamQuotaDisplayGroup = Omit<
  UpstreamQuotaProvider,
  'provider' | 'label'
> & {
  key: string
  modelType: UpstreamQuotaModelType
}

/** Split model pools without summing percentages or merging different sources. */
export function getUpstreamQuotaDisplayGroups(
  providers: UpstreamQuotaProvider[]
): UpstreamQuotaDisplayGroup[] {
  const groups: UpstreamQuotaDisplayGroup[] = []
  for (const provider of providers) {
    const modelGroups = new Map<
      UpstreamQuotaModelType,
      UpstreamQuotaDisplayGroup
    >()
    const fallback = provider.provider === 'codex' ? 'codex' : 'other'
    for (const window of provider.windows) {
      const modelType =
        window.model_type &&
        Object.hasOwn(UPSTREAM_QUOTA_MODEL_NAMES, window.model_type)
          ? (window.model_type as UpstreamQuotaModelType)
          : fallback
      let group = modelGroups.get(modelType)
      if (!group) {
        group = {
          ...provider,
          key: `${provider.provider}:${modelType}`,
          modelType,
          windows: [],
        }
        modelGroups.set(modelType, group)
      }
      const windowKey = window.window_seconds
        ? `${modelType}:${window.window_seconds}`
        : window.key
      const label =
        modelType === 'codex' && window.window_seconds
          ? window.label.split(' · ')[0]
          : window.label
      const existing = group.windows.find((item) => item.key === windowKey)
      if (!existing) {
        group.windows.push({ ...window, key: windowKey, label })
        continue
      }
      const sampleCount = existing.account_count + window.account_count
      if (
        existing.remaining_average != null &&
        window.remaining_average != null &&
        sampleCount > 0
      ) {
        existing.remaining_average =
          (existing.remaining_average * existing.account_count +
            window.remaining_average * window.account_count) /
          sampleCount
      } else {
        existing.remaining_average = undefined
      }
      existing.account_count = sampleCount
      existing.available_count += window.available_count
      existing.remaining_min = Math.min(
        existing.remaining_min,
        window.remaining_min
      )
      existing.remaining_max = Math.max(
        existing.remaining_max,
        window.remaining_max
      )
      if (
        window.reset_at &&
        (!existing.reset_at || window.reset_at < existing.reset_at)
      ) {
        existing.reset_at = window.reset_at
      }
    }
    if (modelGroups.size === 0) {
      const modelType = provider.provider === 'xai' ? 'xai' : fallback
      modelGroups.set(modelType, {
        ...provider,
        key: `${provider.provider}:${modelType}`,
        modelType,
        windows: [],
      })
    }
    groups.push(...modelGroups.values())
  }
  return groups
}
