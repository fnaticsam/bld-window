import { viewport } from '../../web/src/sdk/viewport.ts'
import { hrefOf, targetOf } from './address.web.ts'

type Step = { depth: number; under?: string }
type Stepped = { cockpitStep?: Step } | null

const step = () => (history.state as Stepped)?.cockpitStep
const put = (cockpitStep: Step, href?: string) =>
  history.replaceState({ ...(history.state as Stepped), cockpitStep }, '', href)
const add = (under: string, href: string) =>
  history.pushState({ cockpitStep: { depth: 1, under } }, '', href)

let depth = 0
let hash = ''
let arrive: (() => void) | undefined

function follow() {
  if (!step()) put({ depth: depth + 1, under: hash })
  depth = step()!.depth
  hash = location.hash
}

export function startTrail() {
  if (!step()) {
    const target = targetOf(location.hash)
    const lanes = target && hrefOf(target.place, { page: 'lanes' })
    const asked = location.hash
    const isDeeper = lanes !== undefined && lanes !== asked && viewport() === 'phone'
    put({ depth: 0 }, isDeeper ? lanes : undefined)
    if (isDeeper) add(lanes, asked)
  }
  follow()
  addEventListener('hashchange', follow)
  addEventListener('popstate', () => {
    const settle = arrive
    arrive = undefined
    if (settle) settle()
    else if (location.hash !== hash) dispatchEvent(new HashChangeEvent('hashchange'))
  })
}

export const isUnder = (href: string) => step()?.under === href

export function fromLanes(lanes: string, href: string) {
  const isGoing = arrive !== undefined
  const settle = () => {
    put({ depth: 0 }, lanes)
    if (href !== lanes) add(lanes, href)
    dispatchEvent(new HashChangeEvent('hashchange'))
  }
  const back = Math.min(depth, history.length - 1)
  if (!isGoing && back === 0) {
    settle()
    return
  }
  arrive = settle
  if (!isGoing) history.go(-back)
}
