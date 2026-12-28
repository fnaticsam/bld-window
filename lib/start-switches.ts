import { lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { ignoring, isMissing, meansNone } from './errors.shared.ts'
import { isLockHeld, readOwner } from './lock.ts'
import { projectHome } from './project-paths.ts'
import { asShellWord } from './shell-word.ts'

export const gateSwitch = 'ULTIMATE_REQUIRE_GATE'
export const builtinSwitch = 'ULTIMATE_BUILTIN_EXTENSIONS'
export const bldPath = 'ULTIMATE_BLD'

export const shutOnLinux =
  process.platform === 'linux'
    ? ` On Linux ${gateSwitch}=1 lets nobody in yet, because bld phone add gives no code there.`
    : ''

export function gateIsRequired() {
  const value = process.env[gateSwitch]
  if (value === undefined || value === '0') return false
  if (value === '1') return true
  throw new Error(
    `${gateSwitch} must be 1 to open only to paired devices, or 0, not ${JSON.stringify(value)}. Correct it where this Ultimate starts.`,
  )
}
export const onlyBuiltinExtensions = () => !!process.env[builtinSwitch]

type Started = { home?: string; projectRoot: string }
const markIn = (folder: string) => join(folder, 'only-paired-devices')
const marksOf = ({ home, projectRoot }: Started) =>
  [join(projectRoot, '.ultimate'), ...(home === undefined ? [] : [home])].map(markIn)
async function marksFound(started: Started) {
  const marks = marksOf(started)
  const found = await Promise.all(marks.map((mark) => lstat(mark).catch(ignoring(isMissing))))
  return marks.filter((_, at) => found[at])
}

export async function refuseUngatedStart(started: Started) {
  if (gateIsRequired()) return
  const marks = await marksFound(started)
  if (marks.length)
    throw new Error(
      `This project opens only to paired devices, so it does not start without ${gateSwitch}=1 and ${bldPath}. Start it through its service, or give both. To switch paired devices off for good, delete ${marks.join(' and ')} and start it again.${shutOnLinux}`,
    )
}

const hiddenFromGitSoItIsNeitherCommittedNorCleaned = `# This project starts only with ${gateSwitch}=1.
# To open it without paired devices, stop it, and delete this folder here and in its state directory.
*
`

async function flushFolder(path: string) {
  const folder = await open(path, 'r')
  try {
    await folder.sync()
  } finally {
    await folder.close()
  }
}

async function refuseBesideAnOpenOne({ home, projectRoot }: { home: string; projectRoot: string }) {
  const userHomes = [homedir(), process.env.ULTIMATE_USER_HOME ?? homedir()]
  for (const usual of new Set(userHomes.map((userHome) => projectHome(projectRoot, userHome)))) {
    if (usual === home) continue
    const lock = ['ultimate.lock', 'storage.lock']
      .map((name) => join(usual, name))
      .find((path) => isLockHeld(path))
    const isGated = await lstat(markIn(usual)).catch(ignoring(isMissing))
    if (!lock || isGated) continue
    const pid = (await readOwner(lock).catch(meansNone))?.pid
    const isThisStartByAnotherPath = pid === process.pid
    if (isThisStartByAnotherPath) continue
    throw new Error(
      `This project is already open without paired devices${pid ? ` (process ${pid})` : ''}. Stop that Ultimate where it was started${pid ? `, or run: kill ${pid}` : ''}. Then start this one again.`,
    )
  }
}

async function keepMark(mark: string) {
  const found = await lstat(mark).catch(ignoring(isMissing))
  if (!found) await mkdir(mark, { recursive: true })
  if (!found || found.isDirectory()) {
    const path = join(mark, '.gitignore')
    const written = await readFile(path, 'utf8').catch(ignoring(isMissing))
    if (written !== hiddenFromGitSoItIsNeitherCommittedNorCleaned)
      await writeFile(path, hiddenFromGitSoItIsNeitherCommittedNorCleaned, { flush: true })
    await flushFolder(mark)
  }
  await flushFolder(dirname(mark))
  await flushFolder(dirname(dirname(mark)))
}

export async function keepGate(started: { home: string; projectRoot: string }) {
  await refuseUngatedStart(started)
  if (!gateIsRequired()) return
  await refuseBesideAnOpenOne(started)
  for (const mark of marksOf(started)) await keepMark(mark)
  const startedBeforeItCouldSeeTheMark = refuseBesideAnOpenOne(started)
  await startedBeforeItCouldSeeTheMark
}

export async function refuseStartWhilePaired({
  ultimateRoot,
  ...started
}: Started & { ultimateRoot: string }) {
  const command = `node ${asShellWord(`${ultimateRoot}/bin/ultimate.ts`)} ${asShellWord(started.projectRoot)}`
  if ((await marksFound(started)).length)
    throw new Error(
      `This project opens only to paired devices. Start it through its service, or in a terminal with the path of your bld: ${gateSwitch}=1 ${bldPath}=/path/to/bld ${command}${shutOnLinux && `.${shutOnLinux}`}`,
    )
  if (gateIsRequired())
    throw new Error(`With paired devices on, start it in a terminal: ${command}`)
}
