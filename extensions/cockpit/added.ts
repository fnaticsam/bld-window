import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { Harness } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import type { PlaceSetting } from './api.ts'

type Added = { name: string; color: string }

const AddedDoc = defineDoc<{ places: Added[] }>({
  kind: 'cockpit.added',
  scope: 'conversation',
  version: 1,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ places: [] }),
  checkpointWhen: checkpointEvery(100),
})

const holds =
  (name: string) =>
  ({ id, lanes }: PlaceSetting) =>
    id === name || lanes.includes(name)

export async function withAdded(
  harness: Harness,
  settings: PlaceSetting[],
): Promise<PlaceSetting[]> {
  const doc = await harness.snapshot(AddedDoc, ROOT_CONVERSATION_ID, BACKGROUND_CONTEXT)
  const added = (doc?.places ?? []).filter(({ name }) => !settings.some(holds(name)))
  return [
    ...settings,
    ...added.map(({ name, color }) => ({
      id: name,
      title: name,
      color,
      lanes: [name],
      prototypes: [],
      added: true as const,
    })),
  ]
}

export async function rememberPlace(
  harness: Harness,
  settings: PlaceSetting[],
  { name, color }: Added,
) {
  if ((await withAdded(harness, settings)).some(holds(name))) return
  if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) || !/^#[0-9a-f]{6}$/i.test(color))
    throw new Error(`${name} cannot be added as a project. Add it to cockpit.places.`)
  await harness.commit(async (tx) => {
    const doc = await tx.doc(AddedDoc, ROOT_CONVERSATION_ID)
    if (!doc.places.some((place) => place.name === name)) doc.places.push({ name, color })
  }, BACKGROUND_CONTEXT)
}
