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
import { useTranslation } from 'react-i18next'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import { FundCostSyncSection } from './fund-cost-sync-section'
import { FundModelConsumptionTable } from './fund-model-consumption-table'
import { FundModelCostTable } from './fund-model-cost-table'

export function FundModelCostsCard() {
  const { t } = useTranslation()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Model Costs')}</CardTitle>
        <CardDescription>
          {t(
            'Per-model upstream cost by dimension: input / output / cache read / cache write (CNY per 1M tokens), or per call. Models without an entry use the global default cost.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='flex flex-col gap-4'>
        <FundCostSyncSection />
        <FundModelCostTable />
        <FundModelConsumptionTable />
      </CardContent>
    </Card>
  )
}
