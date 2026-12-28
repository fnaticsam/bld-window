import { glob, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { ServerEvents, SystemInfo } from '../shared/protocol.ts'

export async function restartStatus(port: number, project: string) {
  const response = await fetch(`http://127.0.0.1:${port}/api/events?limit=1`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok || !response.body)
    throw new Error(`Check the local port (HTTP ${response.status}).`)
  const input = Readable.from(response.body)
  let system: SystemInfo | undefined
  let event = ''
  try {
    for await (const line of createInterface({ input })) {
      if (line.startsWith('event: ')) event = line.slice(7)
      if (!line.startsWith('data: ')) continue
      if (event === 'system') system = JSON.parse(line.slice(6))
      if (event !== 'tasks') continue
      if (!system || system.project.root !== resolve(project))
        throw new Error('Check the project path and port before switching releases.')
      const { tasks }: ServerEvents['tasks'] = JSON.parse(line.slice(6))
      const active = Object.values(tasks)
        .filter((task) => task.state.status !== 'sleeping')
        .map(({ id, kind, conversationId, state }) => ({
          id,
          kind,
          conversationId,
          status: state.status,
        }))
      const cwd = dirname(system.persistence.path)
      await stat(system.persistence.path)
      const markers = await Array.fromAsync(
        glob(['background/*/*.pid', 'lander-checks/*.pid', 'tester/*.pid', 'preview-pids/*.pid'], {
          cwd,
        }),
      )
      return {
        sha: system.code.sha,
        generation: system.process.generation,
        active,
        markers: markers.length,
        draining: !!system.draining,
      }
    }
    throw new Error('Incomplete event stream. Check the service and retry.')
  } finally {
    input.destroy()
  }
}

if (import.meta.main) {
  const [port, project] = process.argv.slice(2)
  if (!project || !/^\d+$/.test(port))
    throw new Error('Usage: node scripts/restart-status.ts PORT PROJECT_PATH')
  const result = await restartStatus(Number(port), project)
  console.log(JSON.stringify(result))
  if (result.active.length || result.markers || result.draining) process.exitCode = 2
}
