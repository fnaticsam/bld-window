import type { Ask } from './refs.ts'

export const mayBeApproval = ({ approval, mayApprove }: Pick<Ask, 'approval' | 'mayApprove'>) =>
  approval !== null || !!mayApprove
