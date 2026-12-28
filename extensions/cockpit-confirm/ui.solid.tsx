/**
 * Approving with Face ID or Touch ID. `ApprovalBox` shows exactly what one scan approves, asks for the scan and hands the
 * proof to `deliver`; mount it when the person asks to send, and take it away on `onClose`. Give `unsure` when an earlier
 * try may have arrived: the box says it after the reason, in place of saying that nothing was sent. `useScans` says whether
 * approvals need a scan, undefined until that is known. Enrolling and listing keys are in Settings, under Approvals.
 * `Stars` draws the exact text of an approval: every character stays, words between `**` are bold and the stars faint.
 * Give `whole` when `text` is one part of a longer text, since a hidden character anywhere in it leaves all of it plain.
 */
export { ApprovalBox } from './box.solid.tsx'
export type { Approval } from './box.solid.tsx'
export { useScans } from './keys.solid.tsx'
export { Stars } from './stars.solid.tsx'
