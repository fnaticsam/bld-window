import { shownLane } from '../../lib/lane-name.shared.ts'
import type { PlaceSetting, ServerLane } from '../cockpit/api.ts'
import type { StuckLane } from '../cockpit-models/refs.ts'
import type { Ask } from './refs.ts'

export const isMove = (qid: string) => qid.startsWith('switch:')

type Placed = (
  ask: Ask & { tmux: string | null },
  places: { place: PlaceSetting; lanes: ServerLane[] }[],
) => Ask

function askOfMove(move: StuckLane, places: Parameters<Placed>[1], placed: Placed): Ask {
  const isLane = move.weekEnds === undefined
  const given = {
    qid: move.id,
    revision: null,
    place: null,
    host: move.host,
    lane: move.name,
    lead: null,
    at: move.at,
    delivery: 'terminal',
    truncated: false,
    approval: null,
    comments: false,
    prototype: null,
    questions: [],
  } satisfies Ask
  const ask = isLane ? placed({ ...given, tmux: null }, places) : given
  const question = move.title.replace('{lane}', () => shownLane(ask))
  return {
    ...ask,
    move,
    questions: [{ header: '', question, multiSelect: false, options: [], pictures: [] }],
  }
}

export function withMoves(
  asks: Ask[],
  moves: StuckLane[],
  places: Parameters<Placed>[1],
  placed: Placed,
) {
  const added = moves
    .map((move) => askOfMove(move, places, placed))
    .filter(
      ({ laneId, move }) =>
        move?.state !== 'answer' || !laneId || !asks.some((ask) => ask.laneId === laneId),
    )
  return added.length ? [...asks, ...added].toSorted((a, b) => b.at - a.at) : asks
}
