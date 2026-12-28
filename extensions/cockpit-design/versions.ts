import { claudeLink } from './catalogue.ts'
import type { SourcedVersion } from './catalogue.ts'
import { cleanPath } from './git.ts'
import type { Commit, Repository, TreeFile } from './git.ts'

export type Repo = { name: string; git: Repository; sha: string; shallow: boolean }
export type Repos = Map<string, Repo | { name: string; failed: string }>
export type Located =
  | { state: 'saved'; repo: Repo; sha: string; path: string; from: string }
  | { state: 'missing'; reason: string; link: string | null }

const absent = 'No page saved for this version.'
const missing = (reason: string, link: string | null = null): Located => ({
  state: 'missing',
  reason,
  link,
})
const unconfirmed = (why: string) => missing(`This version cannot be confirmed: ${why}.`)

function pageIn(files: Map<string, TreeFile>, path: string) {
  if (files.has(path)) return /\.html?$/i.test(path) ? path : undefined
  if (files.has(`${path}/index.html`)) return `${path}/index.html`
  const pages = [...files.keys()].filter(
    (file) => /\.html?$/i.test(file) && !file.slice(path.length + 1).includes('/'),
  )
  return pages.length === 1 ? pages[0] : pages
}

const on = (commit: Commit, date: string) => commit.authored === date || commit.committed === date

async function atCommit(repo: Repo, commit: Commit, path: string): Promise<Located> {
  const page = pageIn(await repo.git.tree(commit.sha, path), path)
  if (typeof page === 'string')
    return {
      state: 'saved',
      repo,
      sha: commit.sha,
      path: page,
      from: `${repo.name}: ${page}, as saved on ${commit.committed}`,
    }
  if (page?.length)
    return missing(
      `This version is ${page.length} separate pages with no main one, in ${repo.name}: ${path}.`,
    )
  return missing(absent)
}

async function fromHistory(repo: Repo, path: string, version: SourcedVersion): Promise<Located> {
  const commits = await repo.git.history(repo.sha, path)
  const last = commits.at(0)
  const first = commits.at(-1)
  if (!last || !first) return missing(absent)
  const isFirst = version.label.endsWith('(first commit)')
  if (!isFirst && !version.label.endsWith('(last change)') && commits.length > 1)
    return unconfirmed('its files changed since, and the record does not say which change it was')
  if (repo.shallow && isFirst) return unconfirmed(`the copy of ${repo.name} has no full history`)
  const commit = isFirst ? first : last
  if (!on(commit, version.date))
    return unconfirmed(`its files were saved on ${commit.committed}, not on ${version.date}`)
  return await atCommit(repo, commit, path)
}

function readable(repos: Repos, name: string): Repo | Located {
  const repo = repos.get(name)
  if (!repo)
    return missing(
      `Saved in ${name}, which the cockpit cannot read. Add it to cockpit.prototypeRepos.`,
    )
  return 'failed' in repo ? missing(`${name} cannot be read. ${repo.failed}`) : repo
}

type Round = { n: number; file: string; date: string; title: string }

function roundsOf(json: Buffer | null): Round[] {
  if (!json) return []
  let value: unknown
  try {
    value = JSON.parse(json.toString())
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
  const rounds = (value as { versions?: unknown } | null)?.versions
  if (!Array.isArray(rounds)) return []
  return rounds.filter(
    (round: Partial<Round> | null): round is Round =>
      typeof round?.n === 'number' &&
      typeof round.file === 'string' &&
      typeof round.date === 'string' &&
      typeof round.title === 'string',
  )
}

async function fromRounds(repo: Repo, path: string, version: SourcedVersion): Promise<Located> {
  const cut = path.lastIndexOf('/')
  const folder = path.slice(0, Math.max(cut, 0))
  const at = (file: string) => (folder ? `${folder}/${file}` : file)
  const isIt = (round: Round) =>
    version.label === `v${round.n} ${round.title}` && round.date === version.date
  const files = await repo.git.tree(repo.sha, ...(folder ? [folder] : []))
  if (!files.has(path)) return missing(absent)
  const [now] = await repo.git.read([`${repo.sha}:${path}`])
  const round = roundsOf(now).find(isIt)
  if (!round) return unconfirmed(`${repo.name}: ${path} does not list it`)
  if (path.slice(cut + 1) !== 'versions.json')
    return unconfirmed('several designs share its folder, and none of its files names it')
  if (cleanPath(round.file) && !round.file.includes('/') && files.has(at(round.file)))
    return {
      state: 'saved',
      repo,
      sha: repo.sha,
      path: at(round.file),
      from: `${repo.name}: ${at(round.file)}`,
    }
  const commits = (await repo.git.history(repo.sha, path)).toReversed()
  const lists = await repo.git.read(commits.map(({ sha }) => `${sha}:${path}`))
  const index = lists.findIndex((list) => roundsOf(list).some(isIt))
  const newest = Math.max(...roundsOf(lists[index] ?? null).map(({ n }) => n))
  if (index < 0 || newest !== round.n || (repo.shallow && index === 0))
    return unconfirmed('its files were only saved after a later version replaced them')
  return await atCommit(repo, commits[index], at('index.html'))
}

async function pinned(repos: Repos, page: string): Promise<Located> {
  const [, name, commit, path] = /^([\w.-]+)(?:@([a-f0-9]{40}))?:(.+)$/.exec(page) ?? []
  if (!name || !cleanPath(path) || !/\.html?$/i.test(path))
    return missing('The record names no page the cockpit can open.')
  const repo = readable(repos, name)
  if ('state' in repo) return repo
  const sha = commit ?? repo.sha
  const [body] = await repo.git.read([`${sha}:${path}`])
  if (!body)
    return missing(`The copy of ${name} has no ${path} at ${sha.slice(0, 9)}. Fetch it there.`)
  if (!commit) return { state: 'saved', repo, sha, path, from: `${name}: ${path}` }
  const { at } = await repo.git.commit(sha)
  const day = new Date(at).toISOString().slice(0, 10)
  return { state: 'saved', repo, sha, path, from: `${name}: ${path}, as saved on ${day}` }
}

export async function locate(repos: Repos, version: SourcedVersion): Promise<Located> {
  if (version.page !== undefined) return await pinned(repos, version.page)
  const link = claudeLink(version.source)
  if (link) return missing(`${absent} It was published on claude.ai.`, link)
  const source = /^([\w.-]+):(?!\/\/)(.+)$/.exec(version.source)
  if (!source) return missing(absent)
  const [, name, path] = source
  if (!cleanPath(path)) return missing('The record names no path the cockpit can open.')
  const repo = readable(repos, name)
  if ('state' in repo) return repo
  return /(^|\/)versions[\w-]*\.json$/.test(path)
    ? await fromRounds(repo, path, version)
    : await fromHistory(repo, path, version)
}
