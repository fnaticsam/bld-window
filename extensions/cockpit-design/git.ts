import { spawn } from '../../lib/spawn.ts'

export type TreeFile = { oid: string; size: number }
export type Commit = { sha: string; authored: string; committed: string }
export type Repository = ReturnType<typeof repository>

const outputCap = 48 * 1024 * 1024
const object = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/

export const cleanPath = (path: string) =>
  path !== '' &&
  !/[\p{Cc}\\]/u.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')

export function repository(root: string) {
  const git = (args: string[], input?: string) =>
    new Promise<Buffer>((resolve, reject) => {
      const child = spawn('git', ['--no-replace-objects', '--literal-pathspecs', ...args], {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          LC_ALL: 'C',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_NO_LAZY_FETCH: '1',
          GIT_OPTIONAL_LOCKS: '0',
        },
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        timeout: 20_000,
        killSignal: 'SIGKILL',
      })
      const output: Buffer[] = []
      const complaint: Buffer[] = []
      let size = 0
      child.stdout!.on('data', (data: Buffer) => {
        size += data.length
        if (size > outputCap) child.kill('SIGKILL')
        else output.push(data)
      })
      child.stderr!.on('data', (data: Buffer) => {
        if (complaint.length < 20) complaint.push(data)
      })
      child.stdin?.on('error', (error) => complaint.push(Buffer.from(error.message)))
      child.on('error', reject)
      child.on('close', (code) => {
        if (code === 0 && size <= outputCap) return resolve(Buffer.concat(output))
        const why =
          size > outputCap
            ? 'its answer is too large'
            : Buffer.concat(complaint).toString().trim() || 'it was stopped after 20 seconds'
        reject(new Error(`git ${args[0]} failed in ${root}: ${why}`))
      })
      child.stdin?.end(input)
    })

  async function commit(...refs: string[]): Promise<{ sha: string; at: number }> {
    const names = refs.map((ref) => `${ref}^{commit}`)
    const found = await git(['cat-file', '--batch-check=%(objectname)'], names.join('\n') + '\n')
    const sha = found
      .toString()
      .split('\n')
      .find((line) => object.test(line))
    if (!sha) throw new Error(`${root} has no commit at ${refs.join(' or ')}. Fetch it there.`)
    const at = Number(
      (await git(['show', '-s', '--no-show-signature', '--format=%ct', sha])).toString(),
    )
    return { sha, at: at * 1000 }
  }

  async function history(sha: string, path: string): Promise<Commit[]> {
    const log = await git(['log', '--no-show-signature', '--format=%H %as %cs', sha, '--', path])
    return log
      .toString()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [found, authored, committed] = line.split(' ')
        return { sha: found, authored, committed }
      })
  }

  const shallow = async () =>
    (await git(['rev-parse', '--is-shallow-repository'])).toString().trim() === 'true'

  async function tree(sha: string, ...paths: string[]) {
    const files = new Map<string, TreeFile>()
    const listing = await git(['ls-tree', '-rlz', '--full-tree', sha, '--', ...paths])
    for (const entry of listing.toString().split('\0')) {
      const match = /^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t([^]+)$/.exec(entry)
      if (match && cleanPath(match[3]))
        files.set(match[3], { oid: match[1], size: Number(match[2]) })
    }
    return files
  }

  async function read(names: string[]): Promise<(Buffer | null)[]> {
    if (!names.length) return []
    const data = await git(['cat-file', '--batch'], names.join('\n') + '\n')
    let at = 0
    return names.map((name) => {
      const end = data.indexOf(10, at)
      const [, kind, size] = data.toString('utf8', at, end).split(' ')
      if (kind !== 'blob' && data.toString('utf8', at, end) === `${name} missing`) {
        at = end + 1
        return null
      }
      const start = end + 1
      at = start + Number(size) + 1
      if (end < 0 || !Number.isInteger(Number(size)) || data[at - 1] !== 10)
        throw new Error(`git cat-file gave an answer the cockpit cannot follow in ${root}.`)
      return kind === 'blob' ? data.subarray(start, at - 1) : null
    })
  }

  return { root, commit, history, shallow, tree, read }
}
