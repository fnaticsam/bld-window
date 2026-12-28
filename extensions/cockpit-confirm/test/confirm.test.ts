import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createTestExtensionHost, removeTemps, temp } from '../../../test/helpers.ts'
import { replies } from '../replies.ts'
import { ConfirmApi } from '../api.ts'
import type { ConfirmService } from '../api.ts'
import confirm, { readStatus } from '../server.ts'
import { challengeOf, FIELDS, statementBytes } from '../statement.shared.ts'
import type { Statement } from '../refs.ts'

afterEach(removeTemps)

const statement: Statement = {
  id: '01KD0000000000000000000001',
  kind: 'message',
  actor: 'ultimate:you@example.com',
  host: 'studio',
  lane: 'l-0123456789abcdef',
  session: '5b1f0c1e-7a40-4d0b-9f39-0a6d1f2b3c4d',
  question: '',
  revision: '',
  category: 'deletion',
  issued: '1798000000',
  expires: '1798001800',
  text: 'Delete the March backups.\nKeep April — café 🗑️\nkind 5\n',
}

it('hashes a statement to the same challenge as the Python checker, and no field to another', async () => {
  expect(statementBytes(statement)).toHaveLength(345)
  expect(await challengeOf(statement)).toBe('A7now8o-zmnGXyj97zQvuEb1dW-hae0tcX0a8g97Cck')
  const changed = await Promise.all(
    FIELDS.map((name) => challengeOf({ ...statement, [name]: `${statement[name]}1` })),
  )
  expect(new Set([...changed, await challengeOf(statement)]).size).toBe(FIELDS.length + 1)
  await expect(challengeOf({ ...statement, text: 'half \ud83d' })).rejects.toThrow('not valid text')
})

it('counts scans as off only when nothing is installed, and as broken when the checker fails', async () => {
  const folder = await temp()
  const checker = join(folder, 'checker')
  const keys = join(folder, 'keys.json')
  expect(await readStatus(checker, keys)).toEqual({ state: 'off' })
  await writeFile(keys, '{}')
  expect(await readStatus(checker, keys)).toEqual({
    state: 'broken',
    reason: 'A key is set up, but its checker is missing. Install it again.',
  })
  const answering = async (program: string) => {
    await writeFile(checker, program)
    await chmod(checker, 0o700)
    return await readStatus(checker)
  }
  expect(await answering('#!/missing/python\n')).toMatchObject({ state: 'broken' })
  expect(await answering('#!/bin/sh\necho nonsense\n')).toMatchObject({ state: 'broken' })
  expect(await answering('#!/bin/sh\necho \'{"v":1,"state":"on"}\'; exit 1\n')).toMatchObject({
    state: 'broken',
  })
  expect(
    await answering('#!/bin/sh\necho \'{"v":1,"state":"broken","reason":"Repair it."}\'; exit 1\n'),
  ).toEqual({ state: 'broken', reason: 'Repair it.' })
  expect(
    await answering(
      '#!/bin/sh\necho \'{"v":1,"state":"on","rp":"cockpit.example.com","origins":["https://cockpit.example.com","https://box.example.ts.net:8450"],"credentials":[{"id":"a","name":"Phone","transports":[]}]}\'\n',
    ),
  ).toEqual({
    state: 'on',
    rp: 'cockpit.example.com',
    origins: ['https://cockpit.example.com', 'https://box.example.ts.net:8450'],
    keys: [{ name: 'Phone' }],
  })
})

it('counts scans as on unless the checker says they are off', async () => {
  let checker: unknown = 'relative/checker'
  let service: ConfirmService | undefined
  confirm(
    createTestExtensionHost({
      need: () => ({ setting: async () => checker }),
      implement: (api, given) => {
        if (api === ConfirmApi) service = given as ConfirmService
      },
    }),
  )
  const warn = vi.spyOn(console, 'warn').mockReturnValue()
  expect(await service!.needed()).toBe(true)
  warn.mockRestore()
  const says = async (reply: string) => {
    checker = join(await temp(), 'checker')
    await writeFile(checker as string, `#!/bin/sh\necho '${reply}'\n`)
    await chmod(checker as string, 0o700)
    return await service!.needed()
  }
  expect(await says('nonsense')).toBe(true)
  expect(await says('{"v":1,"state":"on","credentials":[]}')).toBe(true)
  expect(await says('{"v":1,"state":"off"}')).toBe(false)
})

it('passes on only a whole proof', () => {
  const proof = {
    v: 1 as const,
    id: statement.id,
    issued: statement.issued,
    expires: statement.expires,
    credential: 'Y3JlZA',
    authenticatorData: 'YXV0aA',
    clientDataJSON: 'e30',
    signature: 'c2ln',
  }
  expect(replies.proof({ ...proof, extra: 1 })).toEqual(proof)
  expect(() => replies.proof({ ...proof, signature: '' })).toThrow('Reload the page')
  expect(() => replies.proof({ ...proof, clientDataJSON: 'x'.repeat(6000) })).toThrow('Reload')
})
