export const COMMENT_LIMIT = 8000
export const ANSWER_BYTES = 16 * 1024
export const TERMINAL_ANSWER = 9300
export const indentedByLedger = /[\t-\r\u0085\u2028\u2029]/g
export const inTerminalAnswer = (text: string) => text.replaceAll(indentedByLedger, '\n      ')
export const notStoredYet = '0'.repeat(13)
export const placeholders = /(?:`([^`\n]+)` \([^)\n]*\) at `)?(?<!\d)(0{13}-[0-9a-f]{32}\.png)/g
