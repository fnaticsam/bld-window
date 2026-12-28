import { exec } from './exec.ts'
import { accountOf, cannotLookUp, loopbackPort } from './local-account.ts'
import type { LocalCaller } from './local-account.ts'
import { rootProgram } from './root-program.ts'

async function cgroupOf(from: number, to: number) {
  const { stdout } = await exec(
    await rootProgram('/usr/bin/ss', '/usr/sbin/ss'),
    [
      '-4tnHO',
      '--cgroup',
      'state',
      'established',
      `src = 127.0.0.1:${from} and dst = 127.0.0.1:${to}`,
    ],
    { timeout: 5000, env: {} },
  )
  const sockets = stdout.split('\n').filter((line) => line.trim())
  return sockets.length === 1 ? /\scgroup:(.*)$/.exec(sockets[0])?.[1].trim() : undefined
}

export async function localCaller(caller: LocalCaller, serverPort: number) {
  const port = loopbackPort(caller)
  const [uid, cgroup] = await Promise.all([
    accountOf(caller, serverPort),
    cgroupOf(port, serverPort).catch((error: unknown) => {
      throw cannotLookUp(error)
    }),
  ])
  return { uid, cgroup }
}
