import { stat } from 'node:fs/promises'
import { ignoring, isMissing } from './errors.shared.ts'

export async function rootProgram(...paths: string[]) {
  for (const path of paths) {
    const file = await stat(path).catch(ignoring(isMissing))
    if (!file) continue
    const othersCanWrite = (file.mode & 0o022) !== 0
    if (file.uid !== 0 || othersCanWrite)
      throw new Error(`${path} must belong to root and be writable only by root`)
    return path
  }
  throw new Error(`Install ${paths[0]}, which only root can change`)
}
