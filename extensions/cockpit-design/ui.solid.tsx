/** What the cockpit's frame uses of the Plans page: `readDocsAhead` reads what it shows first, so that it opens at once. */
import { prefetch } from '@/sdk/solid'
import { LibraryAction, PlanAction } from './docs-refs.shared.ts'

export async function readDocsAhead(place: string) {
  await prefetch(PlanAction, { place })
  await prefetch(LibraryAction, { place })
}
