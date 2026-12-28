import { cp, mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function linkDependencies(root: string) {
  const target = join(root, 'node_modules')
  await mkdir(target)
  for (const name of await readdir(resolve('node_modules'))) {
    if (name.startsWith('.vite')) continue
    await symlink(resolve('node_modules', name), join(target, name))
  }
}

/** Remove the models this project chose for its own agents from the copy `root`, so a test's server uses the test's provider. */
async function dropModelSettings(root: string) {
  const file = join(root, '.ultimate/settings.json')
  const {
    summaryModel: _summary,
    modelFamilies: _families,
    ...settings
  } = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify(settings, null, 2) + '\n')
}

/**
 * Copy this checkout without Git and without its model settings into the empty folder `root`, linking its installed
 * packages, for a server to run from.
 */
export async function copySource(root: string) {
  await mkdir(root, { recursive: true })
  for (const name of await readdir(resolve('.')))
    if (!['.git', 'node_modules'].includes(name))
      await cp(resolve(name), join(root, name), { recursive: true })
  await dropModelSettings(root)
  await linkDependencies(root)
  const config = join(root, 'vite.config.ts')
  await rename(config, join(root, 'vite.config.source.ts'))
  const fixture = pathToFileURL(resolve('test/fixture-vite.ts')).href
  await writeFile(
    config,
    `import { fileURLToPath } from 'node:url'
import base from './vite.config.source.ts'
const { fixtureConfig } = await import(new URL(${JSON.stringify(fixture)}).href)
export default fixtureConfig(fileURLToPath(new URL('.', import.meta.url)), base)
`,
  )
}
