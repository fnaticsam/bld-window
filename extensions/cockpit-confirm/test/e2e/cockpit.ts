import { spawn } from 'node:child_process'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as forward } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'
import type { BrowserContextOptions, Page } from 'playwright-core'
import { fauxServer } from '../../../../test/helpers.ts'
import { laneId } from '../../../cockpit-lane/sessions.ts'

const login = 'you@example.com'
const origin = 'https://cockpit.example.com'

export const card = {
  qid: 'studio:mail-01KCZZZZZZZZZZZZZZZZZZZZZZ:ask',
  host: 'studio',
  lane: 'my-app',
  tmux: null,
  opened_at: '2026-01-05T10:00:00Z',
  truncated: false,
  delivery: 'ready',
  revision: 'b'.repeat(64),
  approval: { categories: ['spending'], action: 'Buy a third runner' },
  comments: true,
  prototype: null,
  questions: [
    {
      header: 'Runner',
      question: 'Two runners are full.\n\nBuy a third runner?',
      multiSelect: false,
      pictures: [],
      options: [
        {
          label: 'Buy it',
          description: 'Adds $20 a month.\n\nrunners before: 2\nrunners after:  3',
          recommended: true,
          picture: null,
        },
        { label: 'Not now', description: 'Jobs wait.', recommended: false, picture: null },
      ],
    },
  ],
}

export const picker = {
  id: '01KD0000000000000000000002',
  revision: 'c'.repeat(64),
  opened: '2026-01-05T10:00:00Z',
  questions: [
    {
      header: 'Runner',
      question: 'Which runner should go first?',
      multiSelect: false,
      options: [
        {
          label: 'The old one',
          description: 'It fails twice a day.',
          preview: 'runner-1\n  uptime: 41 days',
        },
        { label: 'The new one', description: 'It is idle.' },
      ],
    },
  ],
}

async function startSession(home: string, folder: string) {
  const session = '11111111-2222-4333-8444-555555555555'
  const running = spawn('sleep', ['600'], { stdio: 'ignore' })
  const { pid } = running
  const line = await readFile(`/proc/${pid}/stat`, 'utf8')
  const procStart = line.slice(line.lastIndexOf(')') + 2).split(' ')[19]
  const host = hostname().toLowerCase()
  const lane = laneId(host, '', `terminal-${pid}`)
  const transcript = join(home, '.claude/projects/my-app', `${session}.jsonl`)
  const at = new Date().toISOString()
  const record = { pid, procStart, sessionId: session, entrypoint: 'cli', kind: 'interactive' }
  const feed = {
    v: 1,
    generated_at: at,
    stale: [],
    hosts: { [host]: { checked_at: at } },
    workers: [],
    lanes: [
      { id: lane, host, project: 'my-app', name: 'my-app', agent: 'claude', state: 'working' },
    ],
  }
  for (const path of ['.claude/sessions', '.claude/projects/my-app', '.local/bin'])
    await mkdir(join(home, path), { recursive: true })
  await writeFile(join(home, '.claude/sessions', `${pid}.json`), JSON.stringify(record))
  const said = (prompt?: typeof picker) =>
    [
      { type: 'user', message: { role: 'user', content: 'How full are the runners?' } },
      {
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Both are full.' }] },
      },
      ...(prompt
        ? [
            {
              type: 'assistant',
              message: {
                id: prompt.id,
                role: 'assistant',
                content: [
                  {
                    type: 'tool_use',
                    id: 'ask',
                    name: 'AskUserQuestion',
                    input: { questions: prompt.questions },
                  },
                ],
              },
            },
          ]
        : []),
    ]
      .map((item) => `${JSON.stringify({ ...item, timestamp: at })}\n`)
      .join('')
  await writeFile(
    join(home, '.local/bin/fleet-lanes'),
    `#!/bin/sh\ncat <<'END'\n${JSON.stringify(feed)}\nEND\n`,
    { mode: 0o700 },
  )
  const chat = { host, lane, session, transcript }
  return {
    lane,
    async offer(prompt?: typeof picker) {
      await writeFile(transcript, said(prompt))
      await writeFile(
        join(folder, 'chat.json'),
        JSON.stringify({ ...chat, ...(prompt ? { prompt: { ...prompt, host, session } } : {}) }),
      )
    },
    end: () => running.kill(),
  }
}

export async function startCockpit(home: string, places: object[] = []) {
  const folder = join(home, 'stand-in')
  const project = join(home, 'project')
  await mkdir(folder, { recursive: true })
  await mkdir(join(project, '.ultimate'), { recursive: true })
  const signIn = join(project, '.ultimate/extensions/sign-in')
  await mkdir(signIn, { recursive: true })
  await writeFile(
    join(signIn, 'server.ts'),
    `export default (host) => {
  host.access.allow({ origin: '${origin}', verify: () => ({ login: '${login}' }) })
  return { name: 'sign-in' }
}
`,
  )
  const command = async (name: string) => {
    const path = join(folder, name)
    const program = join(import.meta.dirname, 'stand-in.ts')
    await writeFile(
      path,
      `#!/bin/sh\nexec '${process.execPath}' '${program}' '${folder}' ${name} "$@"\n`,
    )
    await chmod(path, 0o700)
    return path
  }
  await writeFile(
    join(project, '.ultimate/settings.json'),
    JSON.stringify({
      defaultSurface: 'cockpit',
      extensions: { enable: ['cockpit-frame'] },
      cockpit: {
        owner: login,
        devices: ['100.64.0.2'],
        places: [{ id: 'my-app', title: 'My App', color: '#7341ce', lanes: ['my-app'] }, ...places],
        laneQuestion: await command('lane-question'),
        laneMessage: await command('lane-message'),
        fleetConfirm: await command('checker'),
      },
    }),
  )
  const session = await startSession(home, folder)
  const server = await fauxServer({
    userHome: home,
    home: join(home, 'state'),
    ultimateRoot: resolve('.'),
    projectRoot: project,
    port: 0,
  })
  const asTheOwnersDevice = createServer((incoming, outgoing) => {
    const headers = {
      ...incoming.headers,
      host: new URL(origin).host,
      ...(incoming.headers.origin ? { origin } : {}),
      'x-forwarded-for': '100.64.0.2',
      'tailscale-user-login': login,
    }
    const passed = forward(
      new URL(incoming.url!, server.url),
      { method: incoming.method, headers },
      (response) => {
        outgoing.writeHead(response.statusCode!, response.headers)
        response.pipe(outgoing)
      },
    )
    passed.on('error', () => outgoing.destroy())
    outgoing.on('close', () => passed.destroy())
    incoming.pipe(passed)
  })
  await new Promise<void>((listening) => {
    asTheOwnersDevice.listen(0, '127.0.0.1', listening)
  })
  const url = `http://localhost:${(asTheOwnersDevice.address() as AddressInfo).port}`
  return {
    url,
    folder,
    session,
    async close() {
      session.end()
      asTheOwnersDevice.closeAllConnections()
      asTheOwnersDevice.close()
      await server.close()
    },
  }
}

export type Cockpit = Awaited<ReturnType<typeof startCockpit>>

export async function openPage(
  cockpit: Cockpit,
  newPage: (options?: BrowserContextOptions) => Promise<Page>,
  viewport: { width: number; height: number },
  change: Record<string, unknown> = {},
  prompt?: typeof picker,
) {
  const page = await newPage({ viewport, isMobile: viewport.width < 720, hasTouch: true })
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('WebAuthn.enable')
  const { authenticatorId } = await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.route(`${cockpit.url}/enrol`, (route) => route.fulfill({ body: 'Enrol' }))
  await page.goto(`${cockpit.url}/enrol`)
  const key = await page.evaluate(async () => {
    const made = (await navigator.credentials.create({
      publicKey: {
        rp: { id: 'localhost', name: 'Cockpit' },
        user: { id: new Uint8Array(16), name: 'you', displayName: 'You' },
        challenge: new Uint8Array(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      },
    })) as PublicKeyCredential
    const spki = (made.response as AuthenticatorAttestationResponse).getPublicKey()!
    return { id: made.id, spki: btoa(String.fromCharCode(...new Uint8Array(spki))) }
  })
  const setup = {
    state: 'on',
    rp: 'localhost',
    origin: cockpit.url,
    credentials: [{ ...key, name: 'Phone and laptop', transports: ['internal'] }],
    ...change,
  }
  for (const name of ['answer.json', 'sent.json'])
    await rm(join(cockpit.folder, name), { force: true })
  await cockpit.session.offer(prompt)
  await writeFile(join(cockpit.folder, 'setup.json'), JSON.stringify(setup))
  await writeFile(join(cockpit.folder, 'card.json'), JSON.stringify(card))
  return { page, devtools, authenticatorId }
}
