import type { ConversationId } from '@earendil-works/pi-durable'
import { join } from 'node:path'
import { spawn } from './spawn.ts'

const LONGEST_CHECK_MS = 5000

export const testRefusal = (
  userHome: string,
  call: {
    command: string
    cwd: string | undefined
    conversation: ConversationId
    isWorker: boolean
  },
): Promise<string | undefined> =>
  new Promise((resolve) => {
    const child = spawn(join(userHome, '.local/bin/test-guard'), [], {
      stdio: ['pipe', 'ignore', 'pipe'],
      timeout: LONGEST_CHECK_MS,
      killSignal: 'SIGKILL',
    })
    let reason = ''
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (reason += chunk))
    child.on('error', () => resolve(undefined))
    child.on('close', (code) => resolve(code === 2 ? reason.trim() : undefined))
    child.stdin.on('error', () => resolve(undefined))
    child.stdin.end(
      JSON.stringify({
        tool_name: 'Bash',
        cwd: call.cwd,
        session_id: String(call.conversation),
        ...(call.isWorker && { agent_id: String(call.conversation) }),
        tool_input: { command: call.command },
      }),
    )
  })
