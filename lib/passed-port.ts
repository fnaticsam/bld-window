import { once } from 'node:events'
import type { Server } from 'node:net'

const firstPassedFd = 3

export async function listenOnPassedSocket(server: Server, port: number) {
  const { LISTEN_PID, LISTEN_FDS } = process.env
  for (const key of ['LISTEN_PID', 'LISTEN_PIDFDID', 'LISTEN_FDS', 'LISTEN_FDNAMES'])
    delete process.env[key]
  if (LISTEN_PID !== String(process.pid)) return false
  try {
    if (LISTEN_FDS !== '1') throw new Error(`${LISTEN_FDS} sockets, not one`)
    server.listen({ fd: firstPassedFd })
    await once(server, 'listening')
    const at = server.address()
    if (typeof at === 'object' && at?.address === '127.0.0.1' && at.port === port) return true
    server.close()
    throw new Error(JSON.stringify(at))
  } catch (error) {
    console.error(
      `systemd passed something else than a socket on 127.0.0.1:${port} (${String(error)}). Opening the port without it; correct ListenStream in the socket unit.`,
    )
    return false
  }
}
