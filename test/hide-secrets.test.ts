import { expect, it } from 'vitest'
import { hideField, hideSecrets, hideSecretsInLines } from '../lib/hide-secrets.shared.ts'

const made = 'Ab3dEf6hIj9kLm2nOp5q'
const label = 'PRIVATE KEY'
const runAs = ['node', 'node'].join(':')

it.each([
  [`FAKE_API_KEY=sk-ant-${made}`, 'FAKE_API_KEY=[hidden]'],
  [`printed sk-${made} here`, 'printed [hidden] here'],
  [`one\\nghp_${made}\\ntwo`, 'one\\n[hidden]\\ntwo'],
  [`github_pat_${made} xoxb-${made}`, '[hidden] [hidden]'],
  [['AKIA', 'ABCDEFGHIJKLMNOP'].join(''), '[hidden]'],
  [`eyJhbGciOiJ9.eyJzdWIiOiIx.${made}`, '[hidden]'],
  [`curl -H "Authorization: Bearer ${made}" url`, 'curl -H "Authorization: Bearer [hidden]" url'],
  ['Cookie: a=b; c=d', 'Cookie: [hidden]'],
  ['postgres://user:made-up@db/garden', 'postgres://user:[hidden]@db/garden'],
  ['DB_PASSWORD=tomato npm start', 'DB_PASSWORD=[hidden] npm start'],
  ['{"password": "tomato", "n": 1}', '{"password": "[hidden]", "n": 1}'],
  ['{\\"clientSecret\\":\\"tomato\\"}', '{\\"clientSecret\\":\\"[hidden]\\"}'],
  ['MY_PASS=tomato', 'MY_PASS=[hidden]'],
  ['DB_PASSWORD=to,ma)to1 next', 'DB_PASSWORD=[hidden] next'],
  ['connect(password=to,ma)to1, port=5)', 'connect(password=[hidden], port=5)'],
  ['curl -s -u user:to,ma)to https://x', 'curl -s -u user:[hidden] https://x'],
  ['curl x \\\n  --user "user:to mato"', 'curl x \\\n  --user "user:[hidden]"'],
  [`GOCSPX-${made}`, '[hidden]'],
  [`SG.${made}.${made}${made}`, '[hidden]'],
  [`vcp_${made}`, '[hidden]'],
  [`https://hooks.slack.com/services/T0AB/B0CD/${made}`, 'https://[hidden]'],
  ['login --password tomato42 --quiet', 'login --password [hidden] --quiet'],
  [`a\n-----BEGIN RSA ${label}-----\n${made}\n-----END RSA ${label}-----\nb`, 'a\n[hidden]\nb'],
  [`-----BEGIN ${label}-----\n${made.repeat(3)}\n`, '[hidden]\n'],
])('hides the secret in %s', (text, shown) => {
  expect(hideSecrets(text)).toBe(shown)
  expect(hideSecrets(shown)).toBe(shown)
})

it.each([
  'commit 0123456789abcdef0123456789abcdef01234567',
  'session 01234567-89ab-7def-8123-456789abcdef',
  '/srv/garden/token-store/keys.ts:12:4',
  'max_tokens=4096, MAX_TOKEN=4096, total tokens: 128000',
  'The key: write fewer tokens, and rotate the keys. The secret is patience; no password needed.',
  'const token: string = await readToken(input)',
  'const API_KEY = process.env.API_KEY',
  'curl -H "Authorization: Bearer $API_TOKEN" https://example.com:8080/a@b',
  "typeof input.token === 'string' ? 'secret' : 'secrets'",
  "export const OPEN_KEY = 'settings.open'",
  '.sk-loading-spinner-container { key: value }',
  'docker run -u 1000:1000 x; git push -u origin a:b; curl -u "$LOGIN" x',
  `curl https://example.com\ndocker run -u ${runAs} x`,
  'PASS: 1234 tests, bypass=12345, tests pass: 12',
  'password: z.string().min(8), other: 1',
  'MSG.some_long_property_name.another_long_property',
  'PWD=/home/user basic understanding-of-the-bearer',
])('leaves %s alone', (text) => expect(hideSecrets(text)).toBe(text))

it('hides a field by its name, unless it only points to the secret', () => {
  expect(hideField('password', 'tomato')).toBe('[hidden]')
  expect(hideField('apiKey', 'tomato')).toBe('[hidden]')
  expect(hideField('token', '$API_TOKEN')).toBe('$API_TOKEN')
  expect(hideField('path', '/srv/garden')).toBe('/srv/garden')
})

it.each([
  'token="',
  'token=\\"',
  'token=',
  'sk-',
  'eyJ',
  'cookie:',
  'password:a1)',
  'password=a,',
  'curl ',
  'curl -u a:',
  'curl -u a:$B ',
  '-----BEGIN PRIVATE KEY-----',
])('takes linear time on a long run of %s', (part) => {
  const started = performance.now()
  hideSecrets(part.repeat(1_000_000 / part.length))
  expect(performance.now() - started).toBeLessThan(2000)
})

it('keeps every line in its place when a hidden value runs over a line break', () => {
  const lines = [
    'DB_PASSWORD="fakefirst1\\',
    'fakesecond2"',
    'const a = 1',
    'DEPLOY_TOKEN=fakeFAKE123456',
  ]
  expect(hideSecretsInLines(lines)).toEqual([
    'DB_PASSWORD="[hidden]',
    '[hidden]"',
    'const a = 1',
    'DEPLOY_TOKEN=[hidden]',
  ])
})
