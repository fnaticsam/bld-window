export const hidden = '[hidden]'

type Run = { start: number; end: number; keep?: boolean }

const charset = (allowed: RegExp) =>
  Array.from({ length: 129 }, (_, code) => allowed.test(String.fromCharCode(code)))
const wordChars = charset(/[\w-]/)
const dottedChars = charset(/[\w.-]/)
const base64Chars = charset(/[\w.~+/=-]/)
const headerChars = charset(/[^\r\n"'\\]/)
const loginChars = charset(/[^\s/@"'`]/)
const plainChars = charset(/[^\s"'`;&|<>,(){}[\]\\=:]/)
const valueChars = charset(/[^\s"'`;&|<>,)}\]\\]/)
const passwordChars = charset(/[^\s"'`;&|<>\\,]/)

function runEnd(text: string, from: number, allowed: boolean[]) {
  let at = from
  while (at < text.length && allowed[Math.min(text.charCodeAt(at), 128)]) at++
  return at
}

const keyBlock = /-----BEGIN (?:[A-Z0-9]{1,20} ){0,4}PRIVATE KEY(?: BLOCK)?-----/g
const keyBlockEnd = /-----END (?:[A-Z0-9]{1,20} ){0,4}PRIVATE KEY(?: BLOCK)?-----/g
const keyLine = /(?:\s|\\[nr]){0,8}[A-Za-z0-9+/=]{40,100}/y
const longestKeyBlock = 16 * 1024

const knownToken = new RegExp(
  [
    'sk-(?:ant|proj|svcacct|or)-[\\w-]{8}',
    '(?:(?<![A-Za-z0-9])|(?<=\\\\[nrt]))sk-[\\w-]{16}',
    '[rs]k_(?:live|test)_\\w{8}',
    'gh[oprsu]_[A-Za-z0-9]{16}',
    '(?:github_pat|sb_secret|lin_api|whsec|sbp|npm|hf)_\\w{16}',
    '(?:glpat|xox[abeoprs]|xapp|tskey)-[\\w-]{10}',
    'fm[12]_[\\w+/=-]{16}',
    '(?:AKIA|ASIA)[A-Z0-9]{16}',
    'AIza[\\w-]{30}',
    'ya29\\.[\\w-]{16}',
    'GOCSPX-[\\w-]{16}',
    '(?<![A-Za-z0-9])SG\\.[\\w-]{16,32}\\.[\\w-]{16}',
    'vc[aikpr]_\\w{16}',
    'hooks\\.slack\\.com/(?:services|triggers|workflows)/[\\w/-]{6}',
    'AGE-SECRET-KEY-1[A-Z0-9]{16}',
    'eyJ[\\w-]{8}',
  ].join('|'),
  'g',
)
const authorization = /(?:bearer|basic)[ \t]{1,8}/gi
const cookieHeader = /cookie["']?[ \t]{0,8}:[ \t]{0,8}/gi
const address = /:\/\//g
const curl = /\bcurl\b/g
const loginFlag =
  /[ \t](?:-u[ \t]{0,8}|-[a-zA-Z]{1,8}u[ \t]{1,8}|--(?:proxy-)?user(?:[ \t]{1,8}|=))(\\{0,3}["'])?|(?<!\\)\r?\n/g

const looksRandom = (text: string) => /\d|[a-z][A-Z]/.test(text)

const secretWord =
  /(key(?:[_-]base)?|token|secret|password|passwd|passphrase|pass|authorization)(?:\\{0,3}["'`]?\]?(:|[ \t]{0,8}(?::=|=>|=(?!=)))[ \t]{0,8}|[ \t]{1,8}(?=[^\s:=-]))/gi
const secretName =
  /(?:token|secret|password|passwd|passphrase|(?:^|[_-])authorization|(?:api|access|secret|private|auth|encryption|signing|master|service|role|admin|account|shared|deploy)[_-]?key|secret[_-]key[_-]base|(?:db|smtp|mail|user|admin|mysql|pg|redis|login)[_-]?pass)$/i
const upperPass = /[A-Z0-9]_PASS$/
const upperKey = /^(?:[A-Z0-9_]*_)?KEY$/
const openKey = /(?:public|publishable|cache|storage|sort|primary|foreign|partition)[_-]?key$/i
const passwordName = /(?:pass(?:word|wd|phrase)?|secret)$/i
const nextField = /,(?:$|\s|[\w-]{1,40}[=:])/y
const longestJudged = 256
const reference =
  /\$(?=[A-Za-z_{(])|[<{%*]|process\.env|os\.(?:environ|getenv)|import\.meta|(?:undefined|null|none|true|false)\b|\[hidden\]|\.\.\./iy
const quote = /\\{0,3}["'`]/y
const scheme = /(?:bearer|basic|token|digest)[ \t]{1,8}/iy

const matchAt = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0]
}

export const namesSecret = (name: string) =>
  !openKey.test(name) && (upperKey.test(name) || upperPass.test(name) || secretName.test(name))

const pointsElsewhere = (text: string, at = 0) => matchAt(reference, text, at) !== undefined

const hiddenLines = (secret: string) => secret.replaceAll(/[^\n]+/g, hidden)

function hideRuns(
  text: string,
  head: RegExp,
  runAfter: (found: RegExpExecArray, at: number) => Run | undefined,
  shownFor: (secret: string) => string = hiddenLines,
) {
  let shown = ''
  let from = 0
  head.lastIndex = 0
  for (let found = head.exec(text); found; found = head.exec(text)) {
    const run = runAfter(found, head.lastIndex)
    if (!run) continue
    head.lastIndex = run.end
    if (run.keep) continue
    shown += text.slice(from, run.start) + shownFor(text.slice(run.start, run.end))
    from = run.end
  }
  return from ? shown + text.slice(from) : text
}

function hideKeyBlocks(text: string, shownFor?: (secret: string) => string) {
  let close: { start: number; end: number } | undefined = { start: -1, end: -1 }
  return hideRuns(
    text,
    keyBlock,
    (found, body) => {
      if (close && close.start < body) {
        keyBlockEnd.lastIndex = body
        const end = keyBlockEnd.exec(text)
        close = end ? { start: end.index, end: keyBlockEnd.lastIndex } : undefined
      }
      if (close && close.start - body < longestKeyBlock)
        return { start: found.index, end: close.end }
      let end = body
      for (let line = matchAt(keyLine, text, end); line; line = matchAt(keyLine, text, end))
        end += line.length
      return { start: found.index, end }
    },
    shownFor,
  )
}

const hideTokens = (text: string) =>
  hideRuns(text, knownToken, ({ 0: head, index: start }, at) => {
    const jwt = head.startsWith('eyJ')
    const end = runEnd(
      text,
      at,
      jwt ? dottedChars : /^(?:fm|hooks)/.test(head) ? base64Chars : wordChars,
    )
    const token = text.slice(start, end)
    const real = jwt ? (token.split('.', 2)[1]?.length ?? 0) >= 10 : /[0-9A-Z]/.test(token)
    return { start, end, keep: !real }
  })

const hideHeaders = (text: string) =>
  hideRuns(
    hideRuns(text, authorization, (_, start) => {
      const end = runEnd(text, start, base64Chars)
      return { start, end, keep: end - start < 16 || !looksRandom(text.slice(start, end)) }
    }),
    cookieHeader,
    ({ input }, start) => {
      const end = runEnd(input, start, headerChars)
      return { start, end, keep: !input.slice(start, end).includes('=') }
    },
  )

const hideLogins = (text: string) =>
  hideRuns(text, address, (_, at) => {
    const end = runEnd(text, at, loginChars)
    const start = at + text.slice(at, end).indexOf(':') + 1
    return {
      start,
      end,
      keep: text[end] !== '@' || start === at || start === end || pointsElsewhere(text, start),
    }
  })

const hideCurlLogins = (text: string) =>
  hideRuns(text, curl, (_, at) => {
    loginFlag.lastIndex = at
    for (let flag = loginFlag.exec(text); flag; flag = loginFlag.exec(text)) {
      const from = loginFlag.lastIndex
      if (flag[0].endsWith('\n')) return { start: at, end: from, keep: true }
      const end = flag[1]
        ? endOfQuoted(text, from, flag[1])
        : endOfPassword(text, from, text.length)
      const start = from + text.slice(from, end).indexOf(':') + 1
      if (start > from && end > start && !pointsElsewhere(text, start)) return { start, end }
      loginFlag.lastIndex = end
    }
    return { start: at, end: text.length, keep: true }
  })

function nameBefore(text: string, end: number) {
  let start = end
  while (start > 0 && end - start < 64 && /[\w-]/.test(text[start - 1])) start--
  return text.slice(start, end)
}

function endOfQuoted(text: string, from: number, mark: string) {
  for (let at = from; at < text.length; at++) {
    if (text[at] === '\n' || text.startsWith(mark, at)) return at
    if (text[at] === '\\' && mark.length === 1) at++
  }
  return text.length
}

function endOfPassword(text: string, from: number, limit: number) {
  let at = runEnd(text, from, passwordChars)
  while (at < limit && text[at] === ',' && matchAt(nextField, text, at) === undefined)
    at = runEnd(text, at + 1, passwordChars)
  while (at > from && /[)\]}]/.test(text[at - 1])) at--
  return at
}

function endOfPlain(text: string, at: number, name: string, tight: boolean) {
  const wordEnd = runEnd(text, at, plainChars)
  const password = passwordName.test(name)
  const value = password
    ? text.slice(at, endOfPassword(text.slice(at, at + longestJudged), 0, longestJudged) + at)
    : text.slice(at, wordEnd)
  if (/^\d+$/.test(value) && (!password || value.length < 4)) return at
  if (!(tight && (password || /^[A-Z0-9_]+$/.test(name)))) {
    if (value.length < (password ? 4 : 8) || !/\d/.test(value)) return at
    if (text[wordEnd] === '(' || text[wordEnd] === '[') return at
  }
  return password ? endOfPassword(text, at, text.length) : runEnd(text, at, valueChars)
}

const hideNamed = (text: string) =>
  hideRuns(text, secretWord, ({ 0: head, 1: ending, 2: sign, index }, valueAt) => {
    const flagged = nameBefore(text, index) + ending
    const name = flagged.replace(/^-+/, '')
    if ((!sign && !flagged.startsWith('--')) || !namesSecret(name)) return undefined
    const mark = matchAt(quote, text, valueAt)
    const inside = valueAt + (mark?.length ?? 0)
    const start = inside + (matchAt(scheme, text, inside)?.length ?? 0)
    if (pointsElsewhere(text, start)) return undefined
    const end =
      mark === undefined
        ? endOfPlain(text, start, name, head === `${ending}=`)
        : endOfQuoted(text, start, mark)
    const spaced = /[ \t]$/.test(head)
    if (mark && spaced && !passwordName.test(name) && !looksRandom(text.slice(start, end)))
      return undefined
    return end > start ? { start, end } : undefined
  })

const hideInLine = (text: string) =>
  hideNamed(hideCurlLogins(hideLogins(hideHeaders(hideTokens(text)))))

export const hideSecrets = (text: string) => hideInLine(hideKeyBlocks(text, () => hidden))

export const hideSecretsInLines = (lines: readonly string[]) =>
  hideInLine(hideKeyBlocks(lines.join('\n'))).split('\n')

export const hideField = (name: string, value: string) =>
  value && (namesSecret(name) || /^(?:set-)?cookie$/i.test(name)) && !pointsElsewhere(value)
    ? hidden
    : hideSecrets(value)
