type Row = { name: string; paired: string | number }
const isRow = (row: unknown): row is Row => {
  const { name, paired } = (row ?? {}) as Partial<Record<keyof Row, unknown>>
  return typeof name === 'string' && (typeof paired === 'string' || typeof paired === 'number')
}

const trustedForMs = 20_000
const markOf = ({ name, paired }: Row) => JSON.stringify([name, paired])

export function pairedDevices(list: () => Promise<unknown>, now: () => number = Date.now) {
  let last: { at: number; marks: Promise<string[]> } | undefined
  async function read() {
    const rows = await list()
    if (!Array.isArray(rows) || !rows.every(isRow))
      throw new Error('bld phone list answered in a form this window does not know. Update both')
    return rows
  }
  async function marks() {
    if (last && now() - last.at < trustedForMs) return await last.marks
    const run = { at: now(), marks: read().then((rows) => rows.map(markOf)) }
    last = run
    try {
      return await run.marks
    } catch (error) {
      if (last === run) last = undefined
      throw error
    }
  }
  return {
    async markOf(name: string) {
      const row = (await read()).find((each) => each.name === name)
      if (row) last = undefined
      return row && markOf(row)
    },
    async isPaired(mark: string | undefined) {
      const live = await marks()
      return mark !== undefined && live.includes(mark)
    },
  }
}
