import type { ActionContext } from '../../server/actions.ts'
import { implementAction } from '../../lib/actions.ts'
import { ProfilesAction, SaveProfilesAction } from './account-refs.shared.ts'

export function requireAccountOwner(ctx: ActionContext) {
  const accounts = ctx.host.codexAccounts
  if (
    !accounts?.owner ||
    ctx.by.source !== 'person' ||
    ctx.device?.login !== accounts.owner ||
    ctx.writer?.login !== accounts.owner
  )
    throw new Error('Open account settings as the configured instance owner.')
  return accounts
}

export const accountActions = {
  profiles: implementAction(ProfilesAction, (_, ctx) =>
    ctx.host.codexAccounts?.owner ? requireAccountOwner(ctx).view() : null,
  ),
  saveProfiles: implementAction(SaveProfilesAction, async (args, ctx) => {
    const accounts = requireAccountOwner(ctx)
    await accounts.save(args)
    return accounts.view()
  }),
}
