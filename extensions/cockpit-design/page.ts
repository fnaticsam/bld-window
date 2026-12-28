import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { confined } from './page-confine.ts'
import { pageRuntime } from './page-runtime.ts'
import type { TreeFile } from './git.ts'
import type { Located } from './versions.ts'

type Saved = Extract<Located, { state: 'saved' }>
export type Checked = (Saved & { picture: string }) | Exclude<Located, Saved>

export type Page =
  | { state: 'saved'; html: string; from: string }
  | { state: 'missing'; reason: string }

const cap = 40 * 1024 * 1024
const largePhoto = 40 * 1024
const kinds: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}
const kindOf = (path: string) => kinds[posix.extname(path).toLowerCase()]

const dataOf = (name: string, body: Buffer, kind = kindOf(name)) =>
  `data:${kind};base64,${body.toString('base64')}`

class NotWhole extends Error {}
class TooLarge extends Error {}

const attribute = (attributes: string, name: string) => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(
    ` ${attributes}`,
  )
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}
const isRemote = (address: string) => /^(?:https?:)?\/\//i.test(address)
const isLocal = (address: string) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(address)

function decoded(address: string) {
  const path = address.split(/[?#]/)[0]
  try {
    return decodeURIComponent(path)
  } catch (error) {
    if (error instanceof URIError) return path
    throw error
  }
}

async function assemble({ repo, sha, path }: Saved) {
  let folder = posix.dirname(path)
  const files = await repo.git.tree(sha)
  const file = files.get(path)
  if (!file) throw new NotWhole(`${path} was never saved`)
  if (file.size > cap) throw new TooLarge()

  const publicRoot = /^(?:.*\/)?public(?=\/)/.exec(path)?.[0] ?? 'public'
  const resolve = (from: string, address: string) => {
    const target = decoded(address)
    if (!target.startsWith('/')) return posix.normalize(posix.join(from, target))
    const inPublic = posix.join(publicRoot, target)
    return files.has(inPublic) ? inPublic : posix.normalize(target.slice(1))
  }

  const bodies = new Map<string, Buffer>()
  async function load(paths: string[]) {
    const wanted = [...new Set(paths)].filter((name) => files.has(name) && !bodies.has(name))
    const total = wanted.reduce((sum, name) => sum + files.get(name)!.size, 0)
    if (total > cap) throw new NotWhole('its files are larger than 40 MB')
    const read = await repo.git.read(wanted.map((name) => files.get(name)!.oid))
    for (const [index, body] of read.entries()) if (body) bodies.set(wanted[index], body)
  }
  async function need(name: string) {
    await load([name])
    const body = bodies.get(name)
    if (!body) throw new NotWhole(`${name} was never saved`)
    return body
  }

  async function css(name: string, depth = 0): Promise<string> {
    if (depth > 5) throw new NotWhole(`${name} is nested too deeply`)
    const source = (await need(name)).toString().replaceAll(/\/\*[^]*?\*\//g, '')
    const from = posix.dirname(name)
    const withImports = await replaceAll(
      source,
      /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;/gi,
      async (all, address) =>
        isLocal(address) ? await css(resolve(from, address), depth + 1) : all,
    )
    return await replaceAll(
      withImports,
      /url\(\s*(["']?)([^"')]+)\1\s*\)/gi,
      async (all, _quote, address) => {
        if (!isLocal(address)) return all
        const target = resolve(from, address)
        if (!kindOf(target) || !files.has(target)) return all
        return `url("${dataOf(target, await need(target))}")`
      },
    )
  }

  const inlined = new Set<string>()
  const late: string[] = []
  const source = (await need(path)).toString().replace(/^\uFEFF/, '')
  const doctype = /^\s*<!doctype[^>]*>/i.exec(source)?.[0] ?? ''
  const base = /<base\b([^>]*)>/i.exec(source.replaceAll(/<!--[^]*?-->/g, ''))?.[1]
  const home = base && attribute(base, 'href')
  if (home && isLocal(home)) folder = resolve(folder, home).replace(/\/$/, '')
  let html = await replaceAll(
    source.slice(doctype.length),
    /<!--[^]*?-->|<script\b([^>]*)>([^]*?)<\/script\s*>|<link\b([^>]*)>|<base\b[^>]*>|<meta\b[^>]*http-equiv[^>]*>/gi,
    async (tag, script, contents, link) => {
      if (link !== undefined) {
        const address = attribute(link, 'href')
        if (!address || !/\bstylesheet\b/i.test(attribute(link, 'rel') ?? '')) return ''
        if (!isLocal(address)) return ''
        const name = resolve(folder, address)
        return `<style>\n${(await css(name)).replace(/<\/style/gi, '<\\/style')}\n</style>`
      }
      if (script === undefined) return tag.startsWith('<!--') ? tag : ''
      const address = attribute(script, 'src')
      const isModule = attribute(script, 'type') === 'module'
      if (address === undefined) {
        if (isModule && /\b(?:import|from)\s*\(?\s*["'][^"']+["']/.test(contents ?? ''))
          throw new NotWhole('it loads script modules the cockpit cannot put together')
        return staysInside(tag)
      }
      if (isRemote(address) && /\sdata-website-id\s*=/i.test(script)) return ''
      if (isRemote(address)) throw new NotWhole(`it needs a script from ${hostOf(address)}`)
      if (!isLocal(address)) return tag
      const name = resolve(folder, address)
      const code = staysInside((await need(name)).toString())
      if (isModule && /^\s*(?:import|export)\b/m.test(code))
        throw new NotWhole('it loads script modules the cockpit cannot put together')
      inlined.add(name)
      const kept = script.replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
      const element = `<script${kept}>\n${safeScript(code)}\n</script>`
      if (isModule || !/\sdefer\b/i.test(script)) return element
      late.push(element)
      return ''
    },
  )
  if (late.length) {
    const end = html.toLowerCase().lastIndexOf('</body')
    const at = end < 0 ? html.length : end
    html = html.slice(0, at) + late.join('\n') + html.slice(at)
  }

  const nearby = [...files.keys()].filter((name) => folder === '.' || name.startsWith(`${folder}/`))
  const relative = (name: string) => posix.relative(folder, name)
  const mentionedIn = (text: string) => (name: string) => {
    const short = relative(name)
    const parent = posix.dirname(short)
    return (
      text.includes(posix.basename(name)) ||
      (parent !== '.' && text.includes(`${posix.basename(parent)}/`))
    )
  }
  const scripts = nearby.filter(
    (name) => name.endsWith('.js') && !inlined.has(name) && mentionedIn(html)(name),
  )
  await load(scripts)
  const extra: Record<string, string> = {}
  for (const name of scripts)
    extra[relative(name)] = staysInside(bodies.get(name)?.toString() ?? '')
  const text = html + Object.values(extra).join('\n')
  let room = cap - Buffer.byteLength(text) - 64 * 1024
  if (room < 0) throw new TooLarge()
  const shared = [...text.matchAll(/["'(](\.\.\/[^"'()\s]+)["')]/g)]
    .map(([, address]) => resolve(folder, address))
    .filter((name) => files.has(name))
  const pictures = [...new Set([...nearby.filter(mentionedIn(text)), ...shared])].filter(kindOf)
  const fitting = pictures.filter((name) => {
    const size = Math.ceil(files.get(name)!.size * 1.34) + name.length + 40
    if (size > room) return false
    room -= size
    return true
  })
  const others = [...new Set([...bodies.keys(), ...pictures])]
    .filter((name) => name !== path)
    .toSorted()
    .map((name) => `${files.get(name)!.oid} ${relative(name)}`)
  return {
    files,
    folder,
    load,
    bodies,
    resolve,
    relative,
    doctype,
    html,
    extra,
    fitting,
    left: pictures.length - fitting.length,
    picture: others.length ? `${file.oid}-${shortHash(others.join('\n'))}` : file.oid,
  }
}

export type CopyOf = (oid: string) => Promise<Buffer | null>

const isLargePhoto = (name: string, { size }: TreeFile) =>
  size > largePhoto && /\.(?:jpe?g|png|webp|avif)$/i.test(name)

const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)

async function embed(
  {
    files,
    folder,
    load,
    bodies,
    resolve,
    relative,
    doctype,
    html,
    extra,
    fitting,
    left,
  }: Awaited<ReturnType<typeof assemble>>,
  from: string,
  copyOf: CopyOf,
): Promise<Page> {
  const whole: string[] = []
  for (const name of fitting) {
    const copy = isLargePhoto(name, files.get(name)!) ? await copyOf(files.get(name)!.oid) : null
    if (copy) extra[relative(name)] = dataOf(name, copy, 'image/webp')
    else whole.push(name)
  }
  await load(whole)
  for (const name of whole) {
    const body = bodies.get(name)
    if (body) extra[relative(name)] = dataOf(name, body)
  }
  const lost = new Set(
    [...html.replaceAll(/<script\b[^]*?<\/script\s*>/gi, '').matchAll(/<img\b([^>]*)>/gi)]
      .map(([, attributes]) => attribute(attributes, 'src') ?? '')
      .filter((address) => address && isLocal(address))
      .map((address) => resolve(folder, address))
      .filter((name) => !files.has(name)),
  ).size
  return {
    state: 'saved',
    html: `${doctype}${confined(`<script>(${safeScript(pageRuntime.toString())})(${scriptJson(extra)})</script>${html}`)}`,
    from: [
      from,
      ...(left ? [`${left} pictures left out to stay under 40 MB`] : []),
      ...(lost
        ? [lost === 1 ? '1 picture was never saved' : `${lost} pictures were never saved`]
        : []),
    ].join('. '),
  }
}

const hostOf = (address: string) => {
  const absolute = address.startsWith('//') ? `https:${address}` : address
  return URL.canParse(absolute) ? new URL(absolute).host : 'another site'
}

const staysInside = (code: string) =>
  code.replaceAll(
    /(?<![\w.$])(?:window\.|document\.)?location\.(?:replace|assign)\((?!\s*\/)/g,
    '__openHash(',
  )

const safeScript = (code: string) =>
  code.replace(/<\/script/gi, '<\\/script').replaceAll('<!--', '<\\!--')

const scriptJson = (value: Record<string, string>) =>
  JSON.stringify(value).replace(
    /[<\u2028\u2029]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

async function replaceAll(
  text: string,
  pattern: RegExp,
  replacement: (all: string, ...groups: string[]) => Promise<string>,
) {
  let result = ''
  let at = 0
  for (const match of text.matchAll(pattern)) {
    const [all, ...groups] = match
    result += text.slice(at, match.index) + (await replacement(all, ...groups))
    at = match.index + all.length
  }
  return result + text.slice(at)
}

function refused(error: unknown): { state: 'missing'; reason: string } {
  if (error instanceof TooLarge)
    return { state: 'missing', reason: 'This page is larger than 40 MB, too large to open here.' }
  if (error instanceof NotWhole)
    return { state: 'missing', reason: `This page is saved, but not whole: ${error.message}.` }
  throw error
}

export async function openPage(located: Located, copyOf: CopyOf): Promise<Page> {
  if (located.state === 'missing') return located
  try {
    return await embed(await assemble(located), located.from, copyOf)
  } catch (error) {
    return refused(error)
  }
}

export async function largePhotos(
  located: Saved,
  has: (oid: string) => boolean,
): Promise<Record<string, string>> {
  const { files, fitting, load, bodies } = await assemble(located)
  const large = fitting.filter(
    (name) => isLargePhoto(name, files.get(name)!) && !has(files.get(name)!.oid),
  )
  await load(large)
  return Object.fromEntries(
    large.map((name) => [files.get(name)!.oid, dataOf(name, bodies.get(name)!)]),
  )
}

export async function checkedPage(located: Located): Promise<Checked> {
  if (located.state === 'missing') return located
  try {
    const { picture } = await assemble(located)
    return { ...located, picture }
  } catch (error) {
    return { ...refused(error), link: null }
  }
}
