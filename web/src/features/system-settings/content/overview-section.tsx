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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MultiSelect } from '@/components/multi-select'

import { SettingsSwitchField } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import { QuotaDisplayNamesForm } from './quota-display-names-form'

const PANEL_SWITCHES = [
  { key: 'console_setting.faq_enabled', label: 'Show FAQ panel' },
  { key: 'console_setting.api_info_enabled', label: 'Show API info panel' },
  {
    key: 'console_setting.announcements_enabled',
    label: 'Show announcements panel',
  },
  {
    key: 'console_setting.uptime_kuma_enabled',
    label: 'Show Uptime Kuma panel',
  },
  {
    key: 'console_setting.setup_guide_enabled',
    label: 'Show setup guide panel',
  },
  {
    key: 'console_setting.performance_health_enabled',
    label: 'Show performance health panel',
  },
  {
    key: 'console_setting.upstream_quota_enabled',
    label: 'Show upstream quota panel',
  },
] as const

const SELECTION_FIELDS = [
  {
    key: 'console_setting.upstream_quota_providers',
    label: 'Displayed quota providers',
    allLabel: 'Show all providers',
    options: [
      { label: 'GPT', value: 'codex' },
      { label: 'Gemini / Claude', value: 'antigravity' },
      { label: 'Grok', value: 'xai' },
      { label: 'Other', value: 'other' },
    ],
  },
  {
    key: 'console_setting.upstream_quota_model_types',
    label: 'Displayed quota model types',
    allLabel: 'Show all model types',
    options: [
      { label: 'GPT', value: 'codex' },
      { label: 'Claude / GPT', value: 'claude-gpt' },
      { label: 'Gemini', value: 'gemini' },
      { label: 'Gemini 4 Argon', value: 'gemini-argon' },
      { label: 'Other', value: 'other' },
    ],
  },
] as const

type SelectionKey = (typeof SELECTION_FIELDS)[number]['key']

export type OverviewSectionDefaults = Record<
  (typeof PANEL_SWITCHES)[number]['key'],
  boolean
> &
  Record<SelectionKey, string>

function parseSelection(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return ['*']
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return ['*']
  }
}

export function OverviewSection(props: {
  defaults: OverviewSectionDefaults
  displayNames?: string
}) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [values, setValues] = useState(props.defaults)
  const defaultsJSON = JSON.stringify(props.defaults)
  const [previousDefaultsJSON, setPreviousDefaultsJSON] = useState(defaultsJSON)
  if (previousDefaultsJSON !== defaultsJSON) {
    setPreviousDefaultsJSON(defaultsJSON)
    setValues(props.defaults)
  }

  const save = async (
    key: keyof OverviewSectionDefaults,
    value: boolean | string
  ) => {
    const previous = values[key]
    setValues((current) => ({ ...current, [key]: value }))
    try {
      await updateOption.mutateAsync({ key, value })
    } catch {
      // The mutation displays the error; restore the last visible selection.
      setValues((current) => ({ ...current, [key]: previous }))
    }
  }

  return (
    <SettingsSection title={t('Overview display')}>
      <p className='text-muted-foreground text-sm'>
        {t('Hides the panel without deleting its content')}
      </p>
      <div className='space-y-2'>
        {PANEL_SWITCHES.map((panel) => (
          <SettingsSwitchField
            key={panel.key}
            controlId={panel.key}
            checked={values[panel.key]}
            onCheckedChange={(checked) => void save(panel.key, checked)}
            label={t(panel.label)}
            disabled={updateOption.isPending}
          />
        ))}
      </div>
      <div className='grid min-w-0 gap-6 sm:grid-cols-2'>
        {SELECTION_FIELDS.map((field) => {
          const selected = parseSelection(values[field.key])
          const all = selected.includes('*')
          return (
            <div key={field.key} className='min-w-0 space-y-2'>
              <label htmlFor={field.key} className='text-sm font-medium'>
                {t(field.label)}
              </label>
              <SettingsSwitchField
                controlId={`${field.key}-all`}
                checked={all}
                onCheckedChange={(checked) =>
                  void save(field.key, JSON.stringify(checked ? ['*'] : []))
                }
                label={t(field.allLabel)}
                disabled={updateOption.isPending}
              />
              <MultiSelect
                id={field.key}
                options={field.options.map((option) => ({
                  ...option,
                  label: t(option.label),
                }))}
                selected={all ? [] : selected}
                onChange={(next) => void save(field.key, JSON.stringify(next))}
                disabled={all || updateOption.isPending}
                placeholder={t(field.label)}
              />
              <p className='text-muted-foreground text-xs'>
                {t('Select items (none selected hides all)')}
              </p>
            </div>
          )
        })}
      </div>
      <p className='text-muted-foreground text-xs'>
        {t('Quota display filters do not disable upstream accounts')}
      </p>
      <QuotaDisplayNamesForm value={props.displayNames ?? '{}'} />
    </SettingsSection>
  )
}
