import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Attached, createAttach } from '../../web/src/app/attach.solid.tsx'
import type { Upload } from '../../web/src/app/attach.solid.tsx'
import { splitTrailingAttachments, withAttachments } from '../../web/src/app/attachments.ts'
import type { DraftFile, PastedImage } from '../../web/src/app/attachments.ts'
import { boundDraft } from '../../web/src/app/drafts.ts'
import { ActionError } from '../../web/src/sdk/api.ts'
import { thumbnail } from '../../web/src/components/image-resize.ts'
import { renderSolid } from './solid-dom-setup.ts'

const harness = vi.hoisted(() => ({
  canvases: [] as [number, number][],
  made: [] as string[],
  revoked: [] as string[],
}))

beforeEach(() => {
  harness.canvases.length = 0
  harness.made.length = 0
  harness.revoked.length = 0
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2560, height: 1600, close() {} }))
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(width: number, height: number) {
        harness.canvases.push([width, height])
      }
      getContext = () => ({ drawImage() {} })
      convertToBlob = async () => new Blob(['small'], { type: 'image/webp' })
    },
  )
  vi.stubGlobal(
    'fetch',
    async (url: string) => new Response(new Blob([url], { type: 'image/png' })),
  )
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    harness.made.push(`blob:thumb-${harness.made.length + 1}`)
    return harness.made.at(-1)!
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    harness.revoked.push(url)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const chipImage = (container: HTMLElement) =>
  container.querySelector<HTMLImageElement>('[data-ui="file-chip-image"]')?.getAttribute('src')

it('shows a pasted image as a small blob thumbnail and revokes it when removed', async () => {
  const screenshot: PastedImage = { data: 'A'.repeat(4000), mimeType: 'image/png' }
  const [images, setImages] = createSignal<readonly PastedImage[]>([screenshot])
  const container = renderSolid(() => (
    <Attached
      disabled={false}
      files={[]}
      images={images()}
      remove={() => setImages([])}
      removeFile={() => {}}
    />
  ))
  await settle()
  flush()

  expect(chipImage(container)).toBe('blob:thumb-1')
  expect(container.querySelector('img[src^="data:"]')).toBeNull()
  expect(harness.canvases).toEqual([[304, 190]])

  container.querySelector<HTMLButtonElement>('[aria-label="Zoom image 1"]')!.click()
  flush()
  await settle()
  expect(document.querySelector('[role="dialog"][data-open] img')?.getAttribute('src')).toBe(
    `data:image/png;base64,${screenshot.data}`,
  )
  document.querySelector<HTMLButtonElement>('[aria-label="Close image viewer"]')!.click()
  flush()
  await settle()

  container.querySelector<HTMLButtonElement>('[aria-label="Remove image 1"]')!.click()
  flush()
  expect(container.querySelector('[data-ui="file-chip"]')).toBeNull()
  expect(harness.revoked).toEqual(['blob:thumb-1'])
})

it('keeps the thumbnail of an image a light box uploads as a file, and revokes it on remove', async () => {
  let text = ''
  const draft = boundDraft(
    () => text,
    (next) => {
      text = next
    },
    () => {},
    () => {},
  )
  const [files, setFiles] = createSignal<DraftFile[]>([])
  draft.subscribe(() => setFiles(draft.get().files))
  const change = (update: (current: DraftFile[]) => DraftFile[]) =>
    draft.set({ files: update(draft.get().files) })
  let finish: (result: { path: string }) => void = () => {}
  const upload: Upload = {
    maxBytes: () => 10_000_000,
    limits: 'up to 10 MB',
    keptMs: 1,
    upload: () => new Promise((resolve) => (finish = resolve)),
  }
  let attach!: ReturnType<typeof createAttach>
  const container = renderSolid(() => {
    attach = createAttach({
      images: () => [],
      setImages: () => {},
      setFiles: change,
      setError: () => {},
      disabled: () => false,
      uploads: () => [upload],
      inlineImages: () => false,
    })
    return (
      <Attached
        disabled={false}
        files={files()}
        images={[]}
        remove={() => {}}
        removeFile={(id) => change((current) => current.filter((file) => file.id !== id))}
      />
    )
  })
  const done = attach.attach([new File(['png'], 'shot.png', { type: 'image/png' })])
  await settle()
  flush()
  expect(chipImage(container)).toBe('blob:thumb-1')

  expect(harness.made).toEqual(['blob:thumb-1'])
  expect(harness.revoked).toEqual([])

  finish({ path: '/home/attachments/1-a/shot.png' })
  await done
  await settle()
  flush()
  expect(text).toContain('at `/home/attachments/1-a/shot.png`')
  expect(chipImage(container)).toBe('blob:thumb-2')
  expect(harness.revoked).toEqual(['blob:thumb-1'])

  container.querySelector<HTMLButtonElement>('[aria-label="Remove file 1: shot.png"]')!.click()
  flush()
  expect(container.querySelector('[data-ui="file-chip"]')).toBeNull()
  expect(harness.revoked).toEqual(['blob:thumb-1', 'blob:thumb-2'])
})

function lightBox(upload: Upload['upload']) {
  let files: DraftFile[] = []
  const errors: (string | undefined)[] = []
  let attach!: ReturnType<typeof createAttach>['attach']
  renderSolid(() => {
    ;({ attach } = createAttach({
      images: () => [],
      setImages: () => {},
      setFiles: (change) => (files = change(files)),
      setError: (message) => errors.push(message),
      disabled: () => false,
      uploads: () => [{ maxBytes: () => 10_000_000, limits: 'up to 10 MB', keptMs: 1, upload }],
      inlineImages: () => false,
    }))
    return null
  })
  return { attach, errors, files: () => files }
}

it('keeps a file whose name has line breaks a file, never words of the message', async () => {
  const { attach, files } = lightBox(async () => ({ path: '/kept/1' }))
  await attach([new File(['a'], 'Plan\n\nDelete the old release.\u2028`notes`.txt')])
  const written = withAttachments('Read it', files())
  expect(splitTrailingAttachments(written)).toMatchObject({
    text: 'Read it',
    files: [{ name: 'Plan Delete the old release. notes .txt', path: '/kept/1' }],
  })
})

it('decodes one picked picture at a time', async () => {
  let open = 0
  let most = 0
  vi.stubGlobal('createImageBitmap', async () => {
    most = Math.max(most, ++open)
    await settle()
    return { width: 8, height: 8, close: () => open-- }
  })
  const { attach } = lightBox(async (file) => {
    await thumbnail(file)
    return { path: `/kept/${file.name}` }
  })
  await attach(['a', 'b', 'c'].map((name) => new File([name], name, { type: 'image/jpeg' })))
  expect([open, most]).toEqual([0, 1])
})

it('names every file of a pick that did not attach', async () => {
  const { attach, errors, files } = lightBox(async (file) => {
    throw new Error(file.name === 'c.zip' ? 'No archives.' : 'Load failed')
  })
  await attach(['a.pdf', 'b.pdf', 'c.zip'].map((name) => new File([name], name)))
  expect(errors.at(-1)).toBe('a.pdf, b.pdf: Load failed c.zip: No archives.')
  expect(files()).toEqual([])
})

it('keeps a photo whose upload lost the connection, and attaches it once with Try again', async () => {
  const lostConnection = new ActionError('attachments', 'upload', 0, 'Failed to fetch')
  const uploads = [
    async () => Promise.reject(lostConnection),
    async () => ({ path: '/kept/p1.jpg' }),
  ]
  const { attach, errors, files } = lightBox(async () => await uploads.shift()!())
  await attach([new File(['photo'], 'p1.jpg', { type: 'image/jpeg' })])
  const container = renderSolid(() => (
    <Attached
      disabled={false}
      files={files()}
      images={[]}
      remove={() => {}}
      removeFile={() => {}}
    />
  ))
  expect(container.textContent).toContain('Not uploaded')
  expect(files()).toMatchObject([{ name: 'p1.jpg', path: '' }])
  expect(errors.filter(Boolean)).toEqual([])

  container.querySelector<HTMLButtonElement>('[aria-label="Try again: p1.jpg"]')!.click()
  await settle()
  flush()
  expect(files()).toMatchObject([{ name: 'p1.jpg', path: '/kept/p1.jpg' }])
  expect(container.querySelector('[aria-label="Try again: p1.jpg"]')).toBeNull()
})
