import { useTranslation } from 'react-i18next'

import { Card } from '@/components/ui/card'

import { FundLedgerTable } from './fund-ledger-table'

export function FundLedgerWorkspace() {
  const { t } = useTranslation()
  return (
    <Card className='rounded-2xl p-3 sm:p-5' aria-label={t('Fund Ledger')}>
      <FundLedgerTable />
    </Card>
  )
}
