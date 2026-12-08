import { z } from 'zod'

export const fundUpstreamConversionSchema = z.object({
  target_currency: z.enum(['cny', 'site_currency']),
  rate: z.number().positive().max(1e12),
  source_units_per_credit: z.number().positive().max(1e12),
})
