type Usage = { used: number; resetAt: number }

export function codexSelection(
  names: string[],
  read: (name: string) => Promise<Usage | undefined>,
  now = Date.now,
) {
  let active = names[0]
  const exhausted = new Map<string, number>()
  const cache = new Map<string, { until: number; reading: Promise<Usage | undefined> }>()

  function blocked(name: string) {
    return (exhausted.get(name) ?? 0) > now()
  }

  function usage(name: string) {
    const cached = cache.get(name)
    if (cached && cached.until > now()) return cached.reading
    const entry = { until: Infinity, reading: read(name) }
    cache.set(name, entry)
    entry.reading = entry.reading.then(
      (value) => {
        const time = now()
        entry.until = time + 15_000
        if (!value || value.resetAt <= time) return undefined
        entry.until = Math.min(time + (value.used >= 99 ? 15_000 : 120_000), value.resetAt)
        if (value.used >= 100 && cache.get(name) === entry) exhausted.set(name, value.resetAt)
        return value
      },
      (error) => {
        if (cache.get(name) === entry) cache.delete(name)
        throw error
      },
    )
    return entry.reading
  }

  return {
    blockedUntil: (name: string) => (blocked(name) ? exhausted.get(name) : undefined),
    changed(name: string) {
      cache.delete(name)
      exhausted.delete(name)
    },
    async choose(excluded: Set<string>, order?: readonly string[]) {
      const available = (name: string) =>
        names.includes(name) && !excluded.has(name) && !blocked(name)
      const usable = (name: string, value: Usage | undefined) =>
        available(name) && value && value.resetAt > now() && value.used < 100
      const current = order ? order[0] : active
      if (current && available(current)) {
        const value = await usage(current)
        if (value && value.used < 99 && usable(current, value)) return current
      }
      const candidates = [current, ...(order ?? names).filter((name) => name !== current)].filter(
        (name) => name && available(name),
      )
      const readings = candidates.map((name) =>
        usage(name).then(
          (value) => ({ name, value }),
          (error: unknown) => ({ error }),
        ),
      )
      const checked: { name: string; value: Usage | undefined }[] = []
      for (const reading of readings) {
        const result = await reading
        if ('error' in result) throw result.error
        const { name, value } = result
        if (value && value.used < 99 && usable(name, value)) {
          active = name
          return name
        }
        checked.push(result)
      }
      const next = checked.find(({ name, value }) => usable(name, value))
      if (next) active = next.name
      return next?.name
    },
    exhaust(name: string, resetAt?: number) {
      const time = now()
      exhausted.set(
        name,
        Math.max(exhausted.get(name) ?? 0, resetAt && resetAt > time ? resetAt : time + 300_000),
      )
      cache.delete(name)
    },
  }
}
