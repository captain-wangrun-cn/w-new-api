import { Link } from '@tanstack/react-router'
import {
  Banknote,
  CalendarRange,
  LayoutDashboard,
  ScrollText,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { FundDialogs } from './components/fund-dialogs'
import { FundLedgerWorkspace } from './components/fund-ledger-workspace'
import { FundMonthlyWorkspace } from './components/fund-monthly-workspace'
import { FundOverviewWorkspace } from './components/fund-overview-workspace'
import { FundPositionPanel } from './components/fund-position-panel'
import { FundPrimaryButtons } from './components/fund-primary-buttons'
import { FundProvider } from './components/fund-provider'

export function FundManagement() {
  const { t } = useTranslation()
  return (
    <FundProvider>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Fund Management')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <FundPrimaryButtons />
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='flex flex-col gap-4'>
            <FundPositionPanel />
            <Tabs defaultValue='overview' className='min-w-0'>
              <TabsList
                aria-label={t('Fund management workspaces')}
                className='bg-background/95 sticky top-0 z-20 flex h-12 w-full justify-start gap-1 overflow-x-auto rounded-xl border p-1 shadow-sm backdrop-blur sm:w-auto'
              >
                <TabsTrigger
                  value='overview'
                  className='min-w-24 flex-none gap-1.5 px-3 sm:flex-1'
                >
                  <LayoutDashboard className='size-4' aria-hidden='true' />
                  {t('Overview')}
                </TabsTrigger>
                <TabsTrigger
                  value='costs'
                  className='min-w-32 flex-none gap-1.5 px-3 sm:flex-1'
                >
                  <Banknote className='size-4' aria-hidden='true' />
                  {t('Costs & Models')}
                </TabsTrigger>
                <TabsTrigger
                  value='monthly'
                  className='min-w-32 flex-none gap-1.5 px-3 sm:flex-1'
                >
                  <CalendarRange className='size-4' aria-hidden='true' />
                  {t('Monthly Analysis')}
                </TabsTrigger>
                <TabsTrigger
                  value='ledger'
                  className='min-w-32 flex-none gap-1.5 px-3 sm:flex-1'
                >
                  <ScrollText className='size-4' aria-hidden='true' />
                  {t('Fund Ledger')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value='overview' className='pt-4'>
                <FundOverviewWorkspace />
              </TabsContent>
              <TabsContent value='costs' className='pt-4'>
                <p className='text-muted-foreground mb-3 text-sm'>
                  {t('Model cost settings have moved to model management.')}
                </p>
                <Button
                  render={
                    <Link to='/models/$section' params={{ section: 'costs' }} />
                  }
                >
                  {t('Configure model costs')}
                </Button>
              </TabsContent>
              <TabsContent value='monthly' className='pt-4'>
                <FundMonthlyWorkspace />
              </TabsContent>
              <TabsContent value='ledger' className='pt-4'>
                <FundLedgerWorkspace />
              </TabsContent>
            </Tabs>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
      <FundDialogs />
    </FundProvider>
  )
}
