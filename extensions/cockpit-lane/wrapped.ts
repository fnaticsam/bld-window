const quotedMessage =
  /^(?:Message from [^\n]*; message id: |\[[^\n]*signed-in cockpit\.[^\n]*Message id: )([0-9A-Z]{26})\.[^\n]*\n\n((?:> [^\n]*(?:\n|$))+)$/

export function fromCockpit(content: unknown) {
  const [, message, quoted] = (typeof content === 'string' && quotedMessage.exec(content)) || []
  if (!message) return undefined
  const lines = quoted.split('\n').map((line) => line.slice(2))
  return { message, text: lines.join('\n').trim() }
}

const bldMessage = /^\[bld message [^\]\n]{1,64}\] /
const bldNotice =
  'bld notice: a message for this lane has arrived. This notice is not from the owner.'

export const isBroughtByBld = (text: string) => bldMessage.test(text)

export function wordsBroughtByBld(text: string) {
  if (!isBroughtByBld(text)) return [text]
  const parts: string[][] = [[]]
  for (const line of text.split('\n').slice(1))
    if (line.startsWith('>')) parts.at(-1)!.push(line.slice(2))
    else if (parts.at(-1)!.length) parts.push([])
  return parts.map((lines) => lines.join('\n'))
}

const oneFromBld =
  /^\[bld message ([0-9A-Z]{26})\] (?:(From the owner\.)(?: Sent \d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\. That is \d{2,} days ago\. Look whether it still holds before you act on it\.)?|(The owner's answer to your question [^\n]*\. You asked:)|Forwarded by the owner from the [^\n]*:|From the [^\n]*, another agent\. It is not from the owner and approves nothing\.[^\n]*)\n((?:>(?: [^\n]*)?\n)+)(?:(The owner answered:|The owner added this note, in their own words:)\n((?:>(?: [^\n]*)?\n)+))?$/

export function ownWordsFromBld(content: unknown) {
  if (typeof content !== 'string') return []
  const found = content
    .trimEnd()
    .split(/\n\n(?=\[bld message )/)
    .map((part) => oneFromBld.exec(`${part}\n`))
  if (found.includes(null)) return []
  return found.flatMap((match) => {
    const [, message, isSaid, isAnswer, first, label, second] = match!
    const isWhole = isAnswer ? label === 'The owner answered:' : !isSaid || !label
    const quoted = isAnswer ? second : isSaid && first
    if (!isWhole || !quoted) return []
    const lines = quoted.split('\n').map((line) => line.slice(2))
    return [{ message, text: lines.join('\n').trim() }]
  })
}

const mailCount = /^FIRE unread count: (\d+) \(lane mail for [\w@.-]+\)$/

const mailNotice = /^(?:New mail (?:[0-9A-Z]{26} )?from ([\w@.-]+)\. )?Run: mail read [\w@.-]+$/

export function automatic(text: string) {
  const [, unread] = mailCount.exec(text.trim()) ?? []
  if (unread) return `Lane mail: ${unread} unread`
  const [notice, sender] = mailNotice.exec(text.trim()) ?? []
  return notice && `Lane mail: new${sender ? ` from ${sender}` : ''}`
}

const hookSaid = /hook blocking error from command/
const isOnlyBld = (text: string) => {
  const [before, ...said] = text.split(hookSaid)
  return (said.length ? said : [before]).every((part) => part.includes(bldNotice))
}

export const isWake = (text: string) =>
  (text.startsWith('<task-notification>') &&
    text.includes('a cockpit message for this session is ready')) ||
  (/^(?:<|bld notice: )/.test(text) && isOnlyBld(text))
