import { createSignal } from 'solid-js'
import { errorMessage } from '@/sdk/solid'
import { inProcess, isConnectionLost } from '../../lib/errors.shared.ts'
import { pace } from '../../lib/timers.shared.ts'
import { dropRemoved, isPictureFile, laneFilesUntil, partsOf } from '../cockpit-lane/ui.solid.tsx'
import { notStoredYet, placeholders } from './limits.shared.ts'

type Upload = { percent: number; stop: () => void; failed?: string; again?: () => void }

const whyNamed = 'the draft names the picture as not attached'
const neverGone = new AbortController().signal
const files = laneFilesUntil(neverGone, () => {})
const [uploads, setUploads] = createSignal<Readonly<Record<string, Upload>>>({})
const change = (id: string, update: Partial<Upload>) =>
  setUploads((all) => (all[id] ? { ...all, [id]: { ...all[id], ...update } } : all))
const forget = (id: string) =>
  setUploads((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)))

export const notStored = (comment: string) =>
  [...comment.matchAll(placeholders)].map(([, name = 'a picture', id]) => ({
    id,
    name,
    ...(uploads()[id] ?? { percent: 0, failed: '' }),
  }))

export const storedIn = (comments: string[]) =>
  comments.reduce((sum, text) => sum + partsOf(text).files.length - notStored(text).length, 0)

export function dropPictures(before: string, after: string) {
  for (const { id } of notStored(before))
    if (!after.includes(id)) {
      uploads()[id]?.stop()
      forget(id)
    }
  dropRemoved(before, after)
}

export const picturesFor = (stored: (waiting: string, id: string) => void): typeof files => ({
  ...files,
  limits: 'up to 60 MB',
  maxBytes: (file) => (isPictureFile(file) ? files.maxBytes(file) : Number.POSITIVE_INFINITY),
  upload: async (file) => {
    if (!isPictureFile(file)) throw new Error('Only pictures attach here.')
    const waiting = `${notStoredYet}-${crypto.randomUUID().replaceAll('-', '')}.png`
    const start = async () => {
      const gone = new AbortController()
      const stop = () => gone.abort()
      setUploads((all) => ({ ...all, [waiting]: { percent: 0, stop } }))
      await pace(0)
      try {
        const { path } = await files.upload(file, {
          signal: gone.signal,
          progress: (sent) =>
            change(waiting, { percent: Math.min(99, Math.floor((sent / file.size) * 100)) }),
        })
        if (gone.signal.aborted) return
        stored(waiting, path)
        forget(waiting)
      } catch (error) {
        if (gone.signal.aborted) return
        change(
          waiting,
          isConnectionLost(error)
            ? { failed: 'The connection was lost.', again: () => inProcess(whyNamed, start()) }
            : { failed: errorMessage(error) },
        )
      }
    }
    inProcess(whyNamed, start())
    return { path: waiting }
  },
})
