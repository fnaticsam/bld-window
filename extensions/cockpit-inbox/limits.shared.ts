export const COMMENT_LIMIT = 8000
export const ANSWER_BYTES = 16 * 1024
export const TERMINAL_ANSWER = 9300
export const notStoredYet = '0'.repeat(13)
export const placeholders = /(?:`([^`\n]+)` \([^)\n]*\) at `)?(?<!\d)(0{13}-[0-9a-f]{32}\.png)/g
