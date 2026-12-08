import { FundCostConfigCard } from './fund-cost-config'
import { FundModelCostsCard } from './fund-model-costs-card'

export function FundCostWorkspace() {
  return (
    <div className='grid items-start gap-5 2xl:grid-cols-[minmax(20rem,0.75fr)_minmax(0,1.25fr)]'>
      <FundCostConfigCard />
      <FundModelCostsCard />
    </div>
  )
}
