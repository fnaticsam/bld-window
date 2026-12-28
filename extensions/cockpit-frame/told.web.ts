import type { Lane, LaneLine } from '../cockpit/refs.ts'
import { isOut } from '../cockpit/ui.solid.tsx'
import { when } from '../cockpit-system/ui.solid.tsx'
import { clock } from './times.web.ts'

const DAY = 24 * 60 * 60_000
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })
const shortest = 24

function lineIn(line: LaneLine, now: number) {
  if (line.out && isOut({ line }, now)) {
    const { until } = line.out
    if (until === undefined) return line.text
    return `Out of Claude until ${when(until, now)}`
  }
  if (now - line.at >= DAY) return undefined
  if (line.out) return `Ran out of Claude, which is back since ${clock(line.out.until!, now)}`
  const said = [...sentences.segment(line.text)].map(({ segment }) => segment.trim())
  const next = said.findIndex((each) => /^(?:your )?next[\s,:]/i.test(each))
  const [first, second] = next < 0 ? said : said.slice(0, next)
  return second && first.length < shortest ? `${first} ${second}` : first
}

export function toldBy({ line: last }: Pick<Lane, 'line'>, now: number) {
  const line = last && lineIn(last, now)
  return line ? { at: last.at, line, whole: last.text } : undefined
}
