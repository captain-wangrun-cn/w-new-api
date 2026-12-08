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
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { ModelMappingEditor } from '../model-mapping-editor'

test('visualOnly mode hides the tabs and Fill Template but keeps the visual table', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <ModelMappingEditor
      value=''
      onChange={onChange}
      visualOnly
      targetModelOptions={['upstream-a', 'upstream-b']}
      sourceLabel='Local Model'
      targetLabel='Upstream Model (real price)'
      visualDescription='Pick the upstream model to import.'
    />
  )
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  expect(screen.queryByRole('tab', { name: 'JSON' })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Fill Template' })
  ).not.toBeInTheDocument()
  expect(screen.getByText('Pick the upstream model to import.')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Add Mapping' }))
  expect(onChange).toHaveBeenLastCalledWith('{}', true)

  const source = screen.getByRole('combobox', { name: 'Local Model' })
  await user.type(source, 'custom-local')
  expect(onChange).toHaveBeenLastCalledWith('{\n  "custom-local": ""\n}', true)

  const target = screen.getByRole('combobox', {
    name: 'Upstream Model (real price)',
  })
  await user.click(target)
  expect(screen.getByRole('option', { name: 'upstream-a' })).toBeVisible()
  await user.click(screen.getByRole('option', { name: 'upstream-a' }))
  expect(onChange).toHaveBeenLastCalledWith(
    '{\n  "custom-local": "upstream-a"\n}',
    false
  )
})

test('visualOnly mode restricts the upstream field to the offered options but still shows a saved unavailable name', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <ModelMappingEditor
      value='{"local-1":"retired-upstream"}'
      onChange={onChange}
      visualOnly
      targetModelOptions={['upstream-a']}
    />
  )
  expect(screen.getByDisplayValue('retired-upstream')).toBeVisible()

  const target = screen.getByRole('combobox', { name: 'Upstream Model Name' })
  await user.click(target)
  expect(screen.getByRole('option', { name: 'upstream-a' })).toBeVisible()
  expect(
    screen.queryByRole('option', { name: 'retired-upstream' })
  ).not.toBeInTheDocument()

  // Typing free text only filters the dropdown; it never commits a custom
  // upstream value.
  await user.type(target, 'hand-typed')
  expect(
    screen.queryByRole('option', { name: 'upstream-a' })
  ).not.toBeInTheDocument()
  expect(onChange).not.toHaveBeenCalled()
  await user.keyboard('{Escape}')
  expect(target).toHaveValue('retired-upstream')
})
