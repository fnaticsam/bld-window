import { AgentModels } from './agents.solid.tsx'
import { FleetChoices } from './fleet.solid.tsx'

export function ModelsAndAccounts() {
  return (
    <div class="flex flex-col gap-8 px-3 text-[13px] leading-[1.45]">
      <FleetChoices />
      <AgentModels />
    </div>
  )
}
