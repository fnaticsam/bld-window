import { localCaller } from '../../lib/local-caller.ts'
import type { Caller } from '../../server/request-security.ts'

const tailscaledCgroup = '/system.slice/tailscaled.service'

export async function requireTailscaledCaller(caller: Caller | undefined, serverPort: number) {
  const refused = (why: string) =>
    new Error(
      `Refused a Tailscale login: ${why}. Open Ultimate at its https address, served by the system's tailscaled.service.`,
    )
  const { uid, cgroup } = await localCaller(caller, serverPort).catch((error: unknown) => {
    throw refused(error instanceof Error ? error.message : String(error))
  })
  if (uid !== '0') throw refused('a program that is not root sent it')
  if (cgroup !== tailscaledCgroup)
    throw refused(`${cgroup ?? 'an unknown service'} sent it, not ${tailscaledCgroup}`)
}
