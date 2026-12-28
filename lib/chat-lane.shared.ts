export const chatLane = (lane: string, id: number) => `${lane}:${id}`

export function chatNamed(lane: string): { lane: string; id: number } | undefined {
  const [, of, id] = /^(ultimate:[a-z0-9-]+):([1-9]\d{0,15})$/.exec(lane) ?? []
  return of ? { lane: of, id: Number(id) } : undefined
}
