export type Refusal = { message: string; reason?: string }

const claimed = (why: string, claim: string, next: string): Refusal => {
  const after = next && ` ${next}`
  return { message: `${why}${claim}${after}`, reason: `${why}.${after}` }
}

export const notSent = (why: string, next = '') => claimed(why, '. Nothing was sent.', next)
export const soNotSent = (why: string, next = '') => claimed(why, ', so nothing was sent.', next)

export const afterEarlierTry = (unsure: string | undefined, { message, reason }: Refusal) =>
  unsure ? `${reason ?? message} ${unsure}`.trim() : message
