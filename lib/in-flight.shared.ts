type Branch = { id: number; busy: boolean; inputAt?: number }
type Index = {
  queue: readonly { conversationId: number }[]
  results: Readonly<
    Record<
      string,
      {
        conversationId?: number
        outcome: 'landed' | 'failed'
        steps: readonly { at: number }[]
        at: number
      }
    >
  >
}

export function inFlight(
  conversation: Branch,
  index: Index,
  working: boolean,
  landings: readonly { from: number; at: number }[],
) {
  if (working) return true
  if (
    landings.some(
      (event) => event.from === conversation.id && event.at >= (conversation.inputAt ?? 0),
    )
  )
    return false
  if (conversation.busy || index.queue.some((item) => item.conversationId === conversation.id))
    return true
  return !Object.values(index.results).some(
    (result) =>
      result.conversationId === conversation.id &&
      result.outcome === 'landed' &&
      (result.steps.at(-1)?.at ?? result.at) >= (conversation.inputAt ?? 0),
  )
}
