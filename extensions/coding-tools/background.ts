import type { ConversationId } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Tx } from '@earendil-works/pi-durable'
import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isMissing, inProcess } from '../../lib/errors.shared.ts'
import { readPidFile, spawnGroup, stopGroup } from '../../lib/process-group.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { BackgroundGroups } from './api.ts'

export type Started = { conversation: ConversationId; name: string }

const groups = (home: string) => join(home, 'background')
const conversationGroups = (home: string, id: string) => join(groups(home), id)
export const startedByThisProcess = (name: string) => name.startsWith(`${process.pid}-`)
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
export const dropHostNodeEnv = 'unset NODE_ENV'

export async function startBackground(
  host: Pick<ExtensionHost, 'home' | 'notice'>,
  conversation: ConversationId,
  cwd: string,
  command: string,
  signal?: AbortSignal,
  timeout?: number,
) {
  if (timeout !== undefined && !(timeout > 0 && timeout * 1000 <= 2_147_483_647))
    throw new Error(
      'Choose a positive background timeout of at most 2147483.647 seconds, or omit it for no limit',
    )
  const directory = conversationGroups(host.home, String(conversation))
  await mkdir(directory, { recursive: true })
  signal?.throwIfAborted()
  const name = `${process.pid}-${randomUUID()}`
  const pidFile = join(directory, `${name}.pid`)
  const log = join(directory, `${name}.log`)
  writeFileSync(log, '')
  const commandFile = join(directory, `${name}.cmd`)
  writeFileSync(commandFile, command)
  let group: ReturnType<typeof spawnGroup>
  try {
    group = spawnGroup(
      'bash',
      ['-c', `exec </dev/null >>${quoted(log)} 2>&1\n${dropHostNodeEnv}\n${command}`],
      { cwd, pidFile },
    )
    if (group.child.pid === undefined) throw new Error('The background command did not start')
  } catch (error) {
    await rm(commandFile, { force: true })
    throw error
  }
  const pid = group.child.pid
  const stop = async () => {
    await stopGroup(pid, { pidFile, leader: group })
    await rm(commandFile, { force: true })
  }
  group.child.stdout.resume()
  let logFailed = false
  group.child.stderr.on('data', (data: Buffer) => {
    if (logFailed) return
    try {
      appendFileSync(log, data)
    } catch (error) {
      logFailed = true
      host.notice(`Background group ${pid}: ${String(error)}`)
    }
  })
  let timedOut = false
  const cancel =
    timeout === undefined
      ? undefined
      : deadline(timeout * 1000, () => {
          if (group.child.exitCode !== null || group.child.signalCode !== null) return
          timedOut = true
          inProcess(
            'a restart stops this recorded group',
            stopGroup(pid, { leader: group }).catch((error: unknown) =>
              host.notice(`Stopping timed-out background group ${pid}: ${String(error)}`),
            ),
          )
        })
  inProcess(
    'this process owns the group until it exits; a restart sweeps what it recorded',
    group.ended
      .then(() => stopGroup(pid, { pidFile, leader: group }))
      .catch((error: unknown) => host.notice(`Background group ${pid}: ${String(error)}`)),
  )
  return {
    pgid: pid,
    log,
    started: { conversation, name },
    stop,
    exited: group.ended.then(() => {
      cancel?.()
      return timedOut
        ? { exitCode: null, signal: 'timeout', timeout }
        : { exitCode: group.child.exitCode, signal: group.child.signalCode }
    }),
  }
}

export async function recordStarted(tx: Tx, { conversation, name }: Started) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  started[conversation] = [...(started[conversation] ?? []), name]
}

type RetainJob = (name: string, conversation: string) => boolean

export async function forgetStarted(tx: Tx, keep: RetainJob) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  for (const [conversation, names] of Object.entries(started)) {
    const kept = names.filter((name) => keep(name, conversation))
    if (kept.length) started[conversation] = kept
    else delete started[conversation]
  }
}

export async function takeStarted(tx: Tx, conversations: ConversationId[]) {
  const { started } = await tx.doc(BackgroundGroups, ROOT_CONVERSATION_ID)
  const taken: Started[] = []
  for (const conversation of conversations) {
    for (const name of started[conversation] ?? []) taken.push({ conversation, name })
    delete started[conversation]
  }
  return taken
}

export async function stopStarted(home: string, taken: Started[]) {
  const failures: string[] = []
  for (const { conversation, name } of taken) {
    const path = join(conversationGroups(home, String(conversation)), name)
    const pidFile = path + '.pid'
    try {
      const pid = await readPidFile(pidFile)
      if (pid) await stopGroup(pid, { pidFile })
      await rm(path + '.log', { force: true })
      await rm(path + '.cmd', { force: true })
    } catch (error) {
      failures.push(`${path}: ${String(error)}`)
    }
  }
  if (failures.length) throw new Error(`Check failed process records: ${failures.join('; ')}`)
}

async function entriesIn(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

export type Swept = {
  conversation: ConversationId
  name: string
  pgid: number | null
  command: string
  log: string | undefined
}

const processFile =
  /^[1-9]\d*-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.(?:cmd|log|pid(?:\.start)?)$/
const groupName = (file: string) => file.slice(0, file.indexOf('.'))

export async function sweepEarlierProcesses(
  home: string,
  keep = startedByThisProcess,
  announce: (swept: Swept) => Promise<void> = async () => {},
  finish?: (retain: RetainJob) => Promise<void>,
) {
  const swept: Swept[] = []
  const blocked = new Map<string, string>()
  for (const entry of await entriesIn(groups(home))) {
    if (
      !entry.isDirectory() ||
      !/^[1-9]\d*$/.test(entry.name) ||
      !Number.isSafeInteger(Number(entry.name))
    )
      continue
    const directory = conversationGroups(home, entry.name)
    let entries
    try {
      entries = (await entriesIn(directory)).filter(
        ({ name }) => processFile.test(name) && !keep(name),
      )
    } catch (error) {
      blocked.set(directory, String(error))
      continue
    }
    for (const [name, group] of Map.groupBy(entries, (file) => groupName(file.name))) {
      const files = new Set(group.filter((file) => file.isFile()).map((file) => file.name))
      const path = join(directory, name)
      const pidFile = path + '.pid'
      const commandFile = files.has(name + '.cmd')
      const hasPid = files.has(name + '.pid')
      if (
        group.some((file) => !file.isFile() && /\.pid(?:\.start)?$/.test(file.name)) ||
        (hasPid && !files.has(name + '.pid.start'))
      ) {
        blocked.set(path, 'Check the .pid and .pid.start files before restarting the job')
        continue
      }
      try {
        const pgid = hasPid ? await readPidFile(pidFile) : undefined
        const command = commandFile ? await readFile(path + '.cmd', 'utf8') : undefined
        if (pgid) await stopGroup(pgid, { pidFile })
        if (command !== undefined)
          swept.push({
            conversation: Number(entry.name) as ConversationId,
            name,
            pgid: pgid ?? null,
            command,
            log: files.has(name + '.log') ? path + '.log' : undefined,
          })
        if (!commandFile && files.has(name + '.log')) await rm(path + '.log', { force: true })
        if (!hasPid && files.has(name + '.pid.start')) await rm(pidFile + '.start', { force: true })
      } catch (error) {
        blocked.set(path, String(error))
      }
    }
  }
  for (const group of swept) {
    const path = join(conversationGroups(home, String(group.conversation)), group.name)
    try {
      await announce(group)
      await rm(path + '.cmd', { force: true })
    } catch (error) {
      blocked.set(path, String(error))
    }
  }
  await finish?.((name, conversation) => {
    const directory = conversationGroups(home, conversation)
    return keep(name) || blocked.has(directory) || blocked.has(join(directory, name))
  })
  if (blocked.size) {
    const details = [...blocked].map(([path, error]) => `${path}: ${error}`)
    throw new Error(`Check the interrupted jobs that could not be recovered: ${details.join('; ')}`)
  }
}

export const forgetCommand = (home: string, { conversation, name }: Started) =>
  rm(join(conversationGroups(home, String(conversation)), `${name}.cmd`), { force: true })
