type Pause = {
  paused: boolean
  since?: number
  limit?: object
  manual?: boolean
  autoPlay?: number | false
}

export const defaultAutoPlayMinutes = 30

export const autoPlayMinutes = (doc: Pick<Pause, 'autoPlay'>) =>
  doc.autoPlay === false ? undefined : (doc.autoPlay ?? defaultAutoPlayMinutes)

export const autoPlayAt = (doc: Pause) =>
  doc.paused && doc.limit && !doc.manual && autoPlayMinutes(doc) && doc.since !== undefined
    ? doc.since + autoPlayMinutes(doc)! * 60_000
    : undefined
