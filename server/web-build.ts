import { readFile, writeFile } from 'node:fs/promises'
import { webAliases } from '../lib/web-alias.ts'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import { build } from 'vite-plus'
import type { Rolldown } from 'vite-plus'
import { webFacet } from '../lib/discovery.ts'
import { extensionModules } from './vite-extensions.ts'

export interface WebBuildRequest {
  ultimateRoot: string
  projectRoot: string
  userHome: string
  outDir: string
  resultFile: string
  cacheDir: string
  broken: Record<string, string>
}
export type WebBuildResult = { inputs: string[] } | { error: { file?: string; message: string } }

const externalSourceMapsForStackTraces = true
const componentNamesInStackTraces = true
const absoluteSourcePath = (source: string, map: string) => resolve(dirname(map), source)
const minPrecompressedBytes = 1024
const brotliOptions = {
  params: {
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    [constants.BROTLI_PARAM_QUALITY]: 10,
  },
}

function startUpFiles(output: Rolldown.RolldownOutput['output']) {
  const chunks = new Map(
    output.flatMap((item) => (item.type === 'chunk' ? [[item.fileName, item] as const] : [])),
  )
  const files = new Set<string>()
  const add = (fileName: string) => {
    const chunk = chunks.get(fileName)
    if (!chunk || files.has(fileName)) return
    files.add(fileName)
    for (const style of chunk.viteMetadata?.importedCss ?? []) files.add(style)
    for (const imported of chunk.imports) add(imported)
  }
  for (const [fileName, { isEntry, facadeModuleId }] of chunks)
    if (isEntry || (facadeModuleId && webFacet([basename(facadeModuleId)]))) add(fileName)
  return files
}

async function precompress(output: Rolldown.RolldownOutput['output'], outDir: string) {
  const startUp = startUpFiles(output)
  await Promise.all(
    output.map(async ({ fileName }) => {
      if (!/\.(js|css|svg|wasm)$/.test(fileName) || !fileName.startsWith('assets/')) return
      const file = join(outDir, fileName)
      const content = await readFile(file)
      if (content.length <= minPrecompressedBytes) return
      await Promise.all([
        promisify(gzip)(content).then((body) => writeFile(file + '.gz', body)),
        startUp.has(fileName) &&
          promisify(brotliCompress)(content, brotliOptions).then((body) =>
            writeFile(file + '.br', body),
          ),
      ])
    }),
  )
}

const request = JSON.parse(process.argv[2]) as WebBuildRequest
let result: WebBuildResult
try {
  const output = (await build({
    configFile: resolve(request.ultimateRoot, 'vite.config.ts'),
    configLoader: 'native',
    root: resolve(request.ultimateRoot, 'web'),
    cacheDir: request.cacheDir,
    logLevel: 'error',
    resolve: { alias: webAliases(request.ultimateRoot) },
    plugins: [
      extensionModules(request.ultimateRoot, request.projectRoot, request.userHome, request.broken),
    ],
    build: {
      outDir: request.outDir,
      emptyOutDir: true,
      sourcemap: externalSourceMapsForStackTraces,
      rolldownOptions: {
        output: {
          keepNames: componentNamesInStackTraces,
          sourcemapPathTransform: absoluteSourcePath,
        },
      },
      reportCompressedSize: false,
      chunkSizeWarningLimit: Number.POSITIVE_INFINITY,
    },
  })) as Rolldown.RolldownOutput
  await precompress(output.output, request.outDir)
  const inputs = output.output.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : []))
  result = {
    inputs: [...new Set(inputs.filter((id) => id.startsWith('/')).map((id) => id.split('?')[0]))],
  }
} catch (error) {
  const first = (error as { errors?: { id?: string; loc?: { file?: string }; message: string }[] })
    .errors?.[0]
  const message = stripVTControlCharacters(first?.message ?? String(error))
  const relativeCodeFrameFile = /╭─\[ (.+?):\d+:\d+ \]/.exec(message)?.[1]
  const file =
    first?.id ??
    first?.loc?.file ??
    (relativeCodeFrameFile && resolve(request.ultimateRoot, relativeCodeFrameFile))
  result = {
    error: {
      file,
      message:
        relativeCodeFrameFile && file ? message.replace(relativeCodeFrameFile, file) : message,
    },
  }
}
await writeFile(request.resultFile, JSON.stringify(result))
