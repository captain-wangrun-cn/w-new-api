import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { createServerError } from '@/lib/server-error-message'

import { getFundSummary } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { FUND_POSITION_QUERY_KEY } from './fund-summary-query'

export function useFundSummary() {
  const { t } = useTranslation()
  return useQuery({
    queryKey: FUND_POSITION_QUERY_KEY,
    queryFn: async () => {
      const result = await getFundSummary()
      if (!result.success || !result.data) {
        throw createServerError(result, t(ERROR_MESSAGES.LOAD_SUMMARY_FAILED))
      }
      return result.data
    },
  })
}
