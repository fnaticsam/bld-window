import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { acquireLock } from '../lib/lock.ts'
import { errnoCode } from '../lib/errors.shared.ts'

export function validateProfileName(name: string): void {
  if (
    typeof name !== 'string' ||
    name === 'default' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name)
  ) {
    throw new Error(
      'Choose a Codex profile other than default with 1–64 letters, digits, underscores or hyphens, starting with a letter or digit',
    )
  }
}

async function profilePath(userHome: string, name: string) {
  validateProfileName(name)
  let directory = userHome
  const uid = process.getuid?.()
  for (const part of ['.ultimate', 'codex-profiles', name]) {
    directory = join(directory, part)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const info = await lstat(directory)
    const forbidden = part === '.ultimate' ? 0o022 : 0o077
    if (!info.isDirectory() || (uid !== undefined && info.uid !== uid) || info.mode & forbidden) {
      throw new Error(`Use a private directory you own at ${directory} (mode 0700, no symlinks)`)
    }
  }
  const authPath = join(directory, 'auth.json')
  try {
    await writeFile(authPath, '{}', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (errnoCode(error) !== 'EEXIST') throw error
  }
  const file = await lstat(authPath)
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    (uid !== undefined && file.uid !== uid) ||
    file.mode & 0o077
  ) {
    throw new Error(`Use a private file you own at ${authPath} (mode 0600, no links)`)
  }
  return authPath
}
export async function openProfile(userHome: string, name: string): Promise<ModelRuntime> {
  const authPath = await profilePath(userHome, name)
  return ModelRuntime.create({
    authPath,
    modelsPath: null,
    allowModelNetwork: false,
    authContext: { env: async () => undefined, fileExists: async () => false },
  })
}

export async function lockProfile(userHome: string, name: string) {
  const path = await profilePath(userHome, name)
  const lock = await acquireLock(path + '.enrollment.lock', { pid: process.pid })
  try {
    const runtime = await openProfile(userHome, name)
    return { runtime, release: () => lock.close() }
  } catch (error) {
    await lock.close()
    throw error
  }
}
