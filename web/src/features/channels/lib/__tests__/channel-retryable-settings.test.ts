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
import { expect, test } from 'vitest'

import type { Channel } from '../../types'
import {
  buildSettingJSON,
  channelFormSchema,
  transformChannelToFormDefaults,
  type ChannelFormValues,
} from '../channel-form'

function baseValues(overrides: Partial<ChannelFormValues>): ChannelFormValues {
  return {
    ...({
      retryable_error_keywords: '',
      retryable_error_max_retries: 0,
      request_timeout_seconds: 0,
      casa_gemini_fix: false,
    } as ChannelFormValues),
    ...overrides,
  }
}

test('buildSettingJSON stores and restores casa_gemini_fix when enabled', () => {
  const enabled = JSON.parse(
    buildSettingJSON(baseValues({ type: 24, casa_gemini_fix: true }))
  )
  expect(enabled.casa_gemini_fix).toBe(true)

  const restored = transformChannelToFormDefaults({
    name: 'Gemini channel',
    type: 24,
    models: 'gemini-test',
    setting: '{"casa_gemini_fix":true}',
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
  } as unknown as Channel)
  expect(restored.casa_gemini_fix).toBe(true)
})

test('buildSettingJSON stores and omits sanitize_tool_schema cleanly', () => {
  expect(JSON.parse(buildSettingJSON(baseValues({})))).not.toHaveProperty(
    'sanitize_tool_schema'
  )

  const enabled = JSON.parse(
    buildSettingJSON(baseValues({ type: 1, sanitize_tool_schema: true }))
  )
  expect(enabled.sanitize_tool_schema).toBe(true)

  const restored = transformChannelToFormDefaults({
    name: 'Strict upstream channel',
    type: 1,
    models: 'gpt-5',
    setting: '{"sanitize_tool_schema":true}',
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
  } as unknown as Channel)
  expect(restored.sanitize_tool_schema).toBe(true)
})

test('buildSettingJSON omits retryable_error_max_retries when zero or keywords are absent', () => {
  expect(JSON.parse(buildSettingJSON(baseValues({})))).not.toHaveProperty(
    'retryable_error_max_retries'
  )
  expect(
    JSON.parse(buildSettingJSON(baseValues({ retryable_error_max_retries: 5 })))
  ).not.toHaveProperty('retryable_error_max_retries')
  expect(
    JSON.parse(
      buildSettingJSON(
        baseValues({
          retryable_error_keywords: 'rate limit',
          retryable_error_max_retries: 5,
        })
      )
    )
  ).toMatchObject({
    retryable_error_keywords: 'rate limit',
    retryable_error_max_retries: 5,
  })
})

test('transformChannelToFormDefaults restores a saved retryable_error_max_retries and defaults to 0', () => {
  const channel = {
    name: 'Retry channel',
    type: 1,
    models: 'gpt-x',
    setting:
      '{"retryable_error_keywords":"quota","retryable_error_max_retries":12}',
  } as unknown as Channel
  const values = transformChannelToFormDefaults({
    ...channel,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
  } as unknown as Channel)
  expect(values.retryable_error_keywords).toBe('quota')
  expect(values.retryable_error_max_retries).toBe(12)

  const without = transformChannelToFormDefaults({
    name: 'Retry channel',
    type: 1,
    models: 'gpt-x',
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
  } as unknown as Channel)
  expect(without.retryable_error_max_retries).toBe(0)
})

test('channelFormSchema bounds retryable_error_max_retries between 0 and 100 as integers', () => {
  const base = baseValues({
    name: 'Retry channel',
    type: 1,
    key: '',
    models: 'gpt-x',
    group: ['default'],
    status: 1,
  } as Partial<ChannelFormValues>)
  for (const value of [0, 1, 100]) {
    expect(
      channelFormSchema.safeParse({
        ...base,
        retryable_error_max_retries: value,
      }).success
    ).toBe(true)
  }
  for (const value of [-1, 101, 1.5]) {
    expect(
      channelFormSchema.safeParse({
        ...base,
        retryable_error_max_retries: value,
      }).success
    ).toBe(false)
  }
})

test('buildSettingJSON omits max_input_tokens when zero and keeps a positive limit', () => {
  expect(JSON.parse(buildSettingJSON(baseValues({})))).not.toHaveProperty(
    'max_input_tokens'
  )
  expect(
    JSON.parse(buildSettingJSON(baseValues({ max_input_tokens: 0 })))
  ).not.toHaveProperty('max_input_tokens')
  expect(
    JSON.parse(buildSettingJSON(baseValues({ max_input_tokens: 200000 })))
  ).toMatchObject({ max_input_tokens: 200000 })
})

test('transformChannelToFormDefaults restores a saved max_input_tokens and defaults to 0', () => {
  const channelInfo = {
    is_multi_key: false,
    multi_key_size: 0,
    multi_key_polling_index: 0,
    multi_key_mode: 'random',
  }
  const saved = transformChannelToFormDefaults({
    name: 'Context channel',
    type: 1,
    models: 'gpt-x',
    setting: '{"max_input_tokens":128000}',
    channel_info: channelInfo,
  } as unknown as Channel)
  expect(saved.max_input_tokens).toBe(128000)

  for (const setting of [undefined, '{}', '{"max_input_tokens":-5}']) {
    const values = transformChannelToFormDefaults({
      name: 'Context channel',
      type: 1,
      models: 'gpt-x',
      setting,
      channel_info: channelInfo,
    } as unknown as Channel)
    expect(values.max_input_tokens).toBe(0)
  }
})

test('channelFormSchema bounds max_input_tokens between 0 and 2147483647 as integers', () => {
  const base = baseValues({
    name: 'Context channel',
    type: 1,
    key: '',
    models: 'gpt-x',
    group: ['default'],
    status: 1,
  } as Partial<ChannelFormValues>)
  for (const value of [0, 1, 2147483647]) {
    expect(
      channelFormSchema.safeParse({ ...base, max_input_tokens: value }).success
    ).toBe(true)
  }
  for (const value of [-1, 2147483648, 1.5]) {
    expect(
      channelFormSchema.safeParse({ ...base, max_input_tokens: value }).success
    ).toBe(false)
  }
})
