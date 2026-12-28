import { formatTime } from '@/sdk/solid'
import type { Deaf } from './refs.ts'

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString()
export const dayOf = (at: number) => day.format(at)
export const wholeTime = (at: number) =>
  isToday(at) ? formatTime(at) : `${dayOf(at)}, ${formatTime(at)}`

const why: Record<Deaf['reason'], string> = {
  not_delivered: 'One is still unread. Open its chat and answer what it asks, or write to it.',
  lane_closed: 'It is closed. Start it again and it gets those still waiting.',
  no_turn: 'It has a question from another lane and has not worked since. Tell it to go on.',
  not_listening: 'It does not listen for them. Write to it once.',
  without_bld: 'It was started without bld. Close it and resume it.',
  paused: 'That Ultimate is paused. Press Play there.',
  limit: 'It got too many in ten minutes. That ends by itself.',
  unknown: 'Run bld check in a terminal to see why.',
}
export const whyDeaf = ({ reason }: Deaf) => why[reason]
