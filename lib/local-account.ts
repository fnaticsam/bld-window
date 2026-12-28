import { readFile } from 'node:fs/promises'

const ipv4 = { path: '/proc/net/tcp', loopback: '0100007F' }
const ipv4OnAnIpv6Socket = {
  path: '/proc/net/tcp6',
  loopback: '0000000000000000FFFF00000100007F',
}
const established = '01'
const hex = (port: number) => port.toString(16).toUpperCase().padStart(4, '0')

export type LocalCaller = { address: string; port: number } | undefined

export function loopbackPort(caller: LocalCaller) {
  if (caller?.address !== '127.0.0.1')
    throw new Error('its connection has no known loopback caller')
  return caller.port
}

export const cannotLookUp = (error: unknown) =>
  new Error(`its connection cannot be looked up (${String(error)})`)

async function rowOf({ path, loopback }: typeof ipv4, from: number, to: number) {
  const table = await readFile(path, 'utf8').catch((error: unknown) => {
    throw cannotLookUp(error)
  })
  const open = ` ${loopback}:${hex(from)} ${loopback}:${hex(to)} ${established} `
  return table.split('\n').find((line) => line.includes(open))
}

export async function accountOf(caller: LocalCaller, serverPort: number) {
  const port = loopbackPort(caller)
  const row =
    (await rowOf(ipv4, port, serverPort)) ?? (await rowOf(ipv4OnAnIpv6Socket, port, serverPort))
  if (!row) throw new Error(`${ipv4.path} does not list its connection as open`)
  const fields = row.trim().split(/\s+/)
  const [uid, inode] = [fields[7], fields[9]]
  const closedSocketsAlsoShowUidZero = !inode || inode === '0'
  return closedSocketsAlsoShowUidZero ? undefined : uid
}
