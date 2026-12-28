type Outgoing = { state: string }
type LaneDraft = { text: string; outgoing: Outgoing[]; lost?: string[] }
type Drafts = Record<string, unknown>
type BuildApp = { keepDrafts: (drafts: string) => void }

const laneDrafts = 'cockpit-lane.drafts'
const answerDrafts = 'cockpit-inbox.drafts'
const mostCharacters = 200_000
const delivered = new Set(['queued', 'sent', 'read'])

const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}') as Drafts

function unsent(key: string): Drafts {
  if (key !== laneDrafts) return stored(key)
  return Object.fromEntries(
    Object.entries(stored(key) as Record<string, LaneDraft>).flatMap(([chat, draft]) => {
      const outgoing = draft.outgoing.filter(({ state }) => !delivered.has(state))
      return draft.text || outgoing.length || draft.lost ? [[chat, { ...draft, outgoing }]] : []
    }),
  )
}

function draftsForApp() {
  let left = mostCharacters
  const newestThatFit = (drafts: Drafts) =>
    Object.fromEntries(
      Object.entries(drafts)
        .toReversed()
        .filter((entry) => {
          const { length } = JSON.stringify(entry)
          if (length > left) return false
          left -= length
          return true
        })
        .toReversed(),
    )
  return JSON.stringify({
    [laneDrafts]: newestThatFit(unsent(laneDrafts)),
    [answerDrafts]: newestThatFit(unsent(answerDrafts)),
  })
}

export function keepDraftsInApp() {
  const { buildApp } = window as { buildApp?: BuildApp }
  if (!buildApp) return
  let handedOver: string | undefined
  const handOver = () => {
    const drafts = draftsForApp()
    if (drafts === handedOver) return
    buildApp.keepDrafts(drafts)
    handedOver = drafts
  }
  const setItem = Reflect.get(Storage.prototype, 'setItem')
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value)
    if (this === localStorage && (key === laneDrafts || key === answerDrafts)) handOver()
  }
  handOver()
}
