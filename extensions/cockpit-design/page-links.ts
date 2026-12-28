import { atOf, docHref } from './docs-place.shared.ts'

export type Links = { place: string; from: string; paths: string[]; own: string | undefined }

const decoded = (part: string) =>
  new URLSearchParams(`part=${part.replaceAll('+', '%2B').replaceAll('&', '%26')}`).get('part')!

const isLocal = (host: string) =>
  /^(?:.+\.)?localhost\.?$|^127\.|^0\.0\.0\.0$|^\[::1?\]$|^\[::ffff:7f/.test(host)

export function linksOf({ place, from, paths, own }: Links) {
  const known = new Set(paths)
  return (url: string) => {
    if (/^https?:\/\//i.test(url)) {
      const to = URL.parse(url)
      return to && !isLocal(to.hostname) && to.hostname !== own ? to.href : undefined
    }
    const base = `https://project.invalid/${from}`
    if (/^[a-z][a-z\d+.-]*:|^[\\/]{2}/i.test(url) || !URL.canParse(url, base)) return undefined
    const [path] = url.split('#')
    const resolved = new URL(path.startsWith('docs/') ? `/${url}` : url, base)
    const target = decoded(resolved.pathname.slice(1))
    const section = decoded(resolved.hash.slice(1))
    return known.has(target) && (target !== from || section)
      ? docHref(place, target, atOf(section ? { section } : {}))
      : undefined
  }
}
