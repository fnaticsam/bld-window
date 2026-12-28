import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { removeTemps, temp } from '../../../../test/helpers.ts'
import { ledgerAt } from '../../ledger.ts'

afterEach(removeTemps)

const sessionIn = (stat: string) => stat.slice(stat.lastIndexOf(')') + 2).split(' ')[3]

it('asks the ledger from the session of the server, the only one it takes answers from', async () => {
  const command = join(await temp(), 'ledger')
  await writeFile(
    command,
    '#!/bin/sh\nread -r stat < /proc/$$/stat\nprintf \'{"stat":"%s"}\' "$stat"\n',
  )
  await chmod(command, 0o700)
  const { stat } = (await ledgerAt(command)('answer', [], {})) as { stat: string }
  expect(sessionIn(stat)).toBe(sessionIn(await readFile('/proc/self/stat', 'utf8')))
})
