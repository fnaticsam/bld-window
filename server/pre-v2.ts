import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const PRE_V2_FILES = ['chapters.json', 'v2-migration.json']
const REMOVED_TASK_KINDS = new Set([
  'acp.anchor',
  'acp.stop-concluded',
  'acp.turn',
  'antigravity.run',
  'board.notice',
  'board.settle',
  'canvas.conclusion',
  'dream.after-compaction',
  'dream.deliver',
  'dream.granted-sleep',
  'dream.handoff-wait',
  'dream.settled',
  'goal.deliver',
  'goal.reminder',
  'keep-warm.ping',
  'lineage.brief',
  'lineage.conclude-landed',
  'lineage.convert',
  'lineage.landing-note',
  'lineage.memorize',
  'lineage.notify',
  'lineage.prompt',
  'lineage.rewind',
  'lineage.side',
  'lineage.survey',
  'phase.classify',
  'questions.board-extract',
  'questions.extract',
  'questions.reply-extract',
  'side-chat.end',
  'side-chat.quiet',
  'side-chat.start',
  'side-chat.transcribe',
  'ultimate.automation-idle',
  'ultimate.automation-run',
  'ultimate.isolate-lifecycle',
  'ultimate.subscription-delivery',
  'ultimate.workspace-lifecycle',
  'ultimate.workspace-prepare',
  'video.prepare',
  'video.remove',
  'voice-live.answer',
  'voice-live.quiet',
  'voice-live.transcribe',
])

function removedWork(database: string, installed: (kind: string) => boolean): string[] {
  if (!existsSync(database)) return []
  using db = new DatabaseSync(database, { readOnly: true, timeout: 5000 })
  // Pi upstream: @earendil-works/pi-durable@1.11.0 src/storage/sqlite/migrations.ts — `tasks.status`, and `kind` in a task's record, read the same in every schema version; the `kind` columns are plain text only since version 3, which every v2 home has. Drop with this check.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tasks'").get())
    return []
  const removed = db
    .prepare(
      `SELECT id, json_extract(record, '$.kind') AS kind FROM tasks
       WHERE status IN ('pending', 'running', 'waiting', 'sleeping', 'completing') ORDER BY id`,
    )
    .all()
    .filter(({ kind }) => REMOVED_TASK_KINDS.has(String(kind)) && !installed(String(kind)))
  if (removed.length === 0) return []
  const inboxCursorOfV2 = db
    .prepare(
      `SELECT 1 FROM documents JOIN document_revisions ON document_id = documents.id
       WHERE documents.kind = 'ultimate.events' AND instr(content, 'inbox/notices') LIMIT 1`,
    )
    .get()
  return inboxCursorOfV2
    ? []
    : removed.map(({ id, kind }) => `${String(kind)} (task ${String(id)})`)
}

export function refusePreV2Home(
  { home }: { home: string; projectRoot: string; userHome: string },
  database: string,
  installed: (kind: string) => boolean,
) {
  const refusal = (reason: string) =>
    new Error(
      `BLD stopped before opening this older project history.\n${home}\n${reason}\n\nThis check did not modify project history. The previous server may still be running. Stop it before copying or backing up the project home.\nBLD has no recovery tool yet. Ask for help from another working project because this project cannot open. Share the reason for refusal without including project data. Recover only on a separate, stopped copy of the entire project home. Never open live data with an older release.\nSee migrations/2026.12.0-v2.md.`,
    )
  const has = (name: string) => existsSync(join(home, name))
  if (has('pending-chapter.json'))
    throw refusal(`A chapter switch was interrupted.\n${join(home, 'pending-chapter.json')}`)
  const files = PRE_V2_FILES.filter(has)
  if (!files.length && has('chapters'))
    throw refusal('There is a chapters folder but no chapters.json to say which chapter is active.')
  const work = files.length ? [] : removedWork(database, installed)
  if (!files.length && !work.length) return
  const why = files.length
    ? `BLD cannot convert this pre-v2 state (${files.join(' and ')}).`
    : `These unfinished tasks belong to features removed in v2: ${work.join(', ')}.`
  throw refusal(why)
}
