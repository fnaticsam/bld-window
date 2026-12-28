import { actionRef } from '../../shared/extension-api.ts'
import type { AccountOrder, AccountView } from '../../shared/account-settings.ts'
export const ProfilesAction = actionRef<null, AccountView | null>('models', 'profiles')
export const SaveProfilesAction = actionRef<AccountOrder, AccountView>('models', 'saveProfiles')
