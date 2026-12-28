import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type {
  CommitChange,
  ConversationId,
  ConversationRecord,
  Cursor,
  EntryId,
  Tx,
} from '@earendil-works/pi-durable'
import { onCommit } from '../../lib/commits.ts'
import { parseEntryId } from '../../lib/ids.shared.ts'
import { yieldToIO } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { UiState } from '../../shared/ui-state.ts'
import { Thread } from './api.ts'

export async function concludedIn(tx: Tx): Promise<Set<ConversationId>> {
  const ids = (await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded']
  return new Set(Array.isArray(ids) ? (ids as ConversationId[]) : [])
}

export async function ownerIn(tx: Tx, id: ConversationId) {
  const concluded = await concludedIn(tx)
  let at = id
  for (;;) {
    const source = concluded.has(at) ? (await tx.doc(Thread, at)).source : undefined
    if (source === undefined) return at
    at = source
  }
}

const ProjectedThrough = defineDoc<Record<string, EntryId>>({
  kind: 'conversations.projected',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

type NewestFirstPass = { through: EntryId; projectedDownTo: ConversationId }
const UnfinishedPass = defineDoc<Record<string, NewestFirstPass>>({
  kind: 'conversations.unfinished-pass',
  checkpointWhen: () => true,
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const conversationsPerSave = 256

export function projection(
  host: Pick<ExtensionHost, 'harness' | 'onOpen' | 'notice' | 'resource'>,
  {
    name,
    batch = 1,
    markOnlyFromCleanCloseToNextOpen = false,
    stale,
  }: {
    name: string
    batch?: number
    markOnlyFromCleanCloseToNextOpen?: boolean
    stale?: (tx: Tx, conversation: ConversationRecord) => Promise<boolean>
  },
  changed: (change: CommitChange, add: (id: ConversationId) => void) => void,
  reconcile: (ids: ConversationId[]) => Promise<void>,
) {
  const consumedMark = host.resource(`conversations.projection.${name}`, () => ({ opened: false }))
  host.onOpen(async (opened) => {
    const harness = host.harness()
    let closed = false
    let failed = false
    let through = parseEntryId(0)
    let draining: Promise<void> | undefined
    let passThrough: EntryId | undefined
    let unsaved = 0
    const live = new Set<ConversationId>()
    const reopened: ConversationId[] = []
    let backlog: ConversationId[] | undefined
    const sawId = (id: EntryId | ConversationId) => {
      through = parseEntryId(Math.max(through, id))
    }
    const finished = () =>
      !!backlog && !failed && !draining && !live.size && !reopened.length && !backlog.length
    const saveFinished = async () => {
      const clean = through
      await harness.commit(async (tx) => {
        ;(await tx.doc(ProjectedThrough, ROOT_CONVERSATION_ID))[name] = clean
        delete (await tx.doc(UnfinishedPass, ROOT_CONVERSATION_ID))[name]
      }, context)
    }
    const saveUnfinished = async (from: ConversationId) => {
      if (passThrough === undefined || failed || ++unsaved * batch < conversationsPerSave) return
      unsaved = 0
      const pass = { through: passThrough, projectedDownTo: from }
      await harness.commit(async (tx) => {
        ;(await tx.doc(UnfinishedPass, ROOT_CONVERSATION_ID))[name] = pass
      }, context)
    }
    const next = () => {
      const ids: ConversationId[] = []
      for (const id of live) {
        if (ids.length === batch) break
        ids.push(id)
      }
      for (const id of ids) live.delete(id)
      if (!ids.length) ids.push(...reopened.splice(-batch))
      if (ids.length) return { ids }
      const older = backlog?.splice(-batch) ?? []
      return { ids: older, from: older[0] }
    }
    const drain = async () => {
      for (;;) {
        await yieldToIO()
        if (closed) return
        const { ids, from } = next()
        if (!ids.length) return
        await reconcile(ids)
          .then(() => (from === undefined ? undefined : saveUnfinished(from)))
          .catch((error: unknown) => {
            failed = true
            if (!closed) host.notice(`Conversation ${name}: ${String(error)}`)
          })
      }
    }
    const schedule = () => {
      if (draining || closed) return
      draining = drain().finally(() => {
        draining = undefined
        if ((live.size || reopened.length || backlog?.length) && !closed) schedule()
      })
    }
    const stop = onCommit(harness, (publication) => {
      for (const change of publication.changes) {
        if (change.type === 'entry' || change.type === 'conversation') sawId(change.value.id)
        changed(change, (id) => void live.add(id))
      }
      if (live.size) schedule()
    })
    const select = async () => {
      const mark = await harness.commit(async (tx) => {
        const marks = await tx.doc(ProjectedThrough, ROOT_CONVERSATION_ID)
        const finishedThrough = marks[name]
        if (markOnlyFromCleanCloseToNextOpen) delete marks[name]
        const pass = (await tx.doc(UnfinishedPass, ROOT_CONVERSATION_ID))[name]
        return finishedThrough === undefined
          ? pass && { ...pass }
          : { through: finishedThrough, projectedDownTo: undefined }
      }, context)
      const watcherMissedChanges = markOnlyFromCleanCloseToNextOpen && consumedMark.opened
      consumedMark.opened = true
      const trusted = watcherMissedChanges ? undefined : mark
      const owners = new Map<ConversationId, ConversationId>()
      const inConcludedTree = (id: ConversationId, concluded: Set<ConversationId>) => {
        for (let at: ConversationId | undefined = id; at !== undefined; at = owners.get(at))
          if (concluded.has(at)) return true
        return false
      }
      const selected: ConversationId[] = []
      let cursor: Cursor | undefined
      do {
        await yieldToIO()
        if (closed) return
        cursor = await harness.commit(async (tx) => {
          const concluded = await concludedIn(tx)
          const page = await tx.scanConversations({}, 256, cursor)
          for (const record of page.items) {
            const { id, owner } = record
            if (owner) owners.set(id, owner.conversationId)
            const newest = await tx.latestEntryId(id)
            sawId(id)
            if (newest !== undefined) sawId(newest)
            if (!inConcludedTree(id, concluded)) reopened.push(id)
            else if (
              trusted === undefined ||
              (trusted.projectedDownTo !== undefined && id < trusted.projectedDownTo)
            )
              selected.push(id)
            else if (
              id > trusted.through ||
              (newest !== undefined && newest > trusted.through) ||
              (await stale?.(tx, record))
            )
              reopened.push(id)
          }
          return page.next
        }, context)
      } while (cursor !== undefined)
      if (closed) return
      backlog = selected
      if (selected.length && !markOnlyFromCleanCloseToNextOpen)
        passThrough = trusted?.through ?? through
    }
    const opening = select()
      .catch((error: unknown) => {
        host.notice(
          `Conversation ${name}: selection incomplete; live updates continue: ${String(error)}`,
        )
      })
      .then(() => {
        schedule()
        return draining
      })
      .then(async () => {
        if (!markOnlyFromCleanCloseToNextOpen && !closed && finished()) await saveFinished()
      })
      .catch((error: unknown) => {
        host.notice(`Conversation ${name}: its mark was not saved: ${String(error)}`)
      })
    opened.defer(async () => {
      closed = true
      stop()
      await opening
      await draining
      if (finished()) await saveFinished()
    })
  })
}
