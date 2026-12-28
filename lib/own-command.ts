import { lstat } from 'node:fs/promises'

export class UnsafeCommand extends Error {}

export async function onlyOursToChange(path: string) {
  const file = await lstat(path)
  const writableByOthers = 0o022
  if (!file.isFile() || file.uid !== process.getuid?.() || file.mode & writableByOthers)
    throw new UnsafeCommand(
      `${path} must be a regular file of this user that nobody else can write. Install it again, then run chmod go-w on it.`,
    )
}
