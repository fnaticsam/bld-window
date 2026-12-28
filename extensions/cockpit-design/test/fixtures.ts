import type { Prototype } from '../refs.ts'

export const prototype = (id: string, change: Partial<Prototype> = {}): Prototype => ({
  id,
  title: `Prototype ${id}`,
  project: 'Garden',
  place: 'garden',
  purpose: 'See every bed at once.',
  status: 'approved',
  evidence: 'docs/DECISIONS.md, 5 January',
  built: null,
  firstDate: '2026-01-02',
  lastDate: '2026-01-05',
  versions: [
    {
      label: 'First idea',
      date: '2026-01-02',
      page: 'missing',
      reason: 'No page saved for this version.',
      link: null,
    },
    { label: 'Beds in rows', date: '2026-01-05', page: 'saved', reason: '', link: null },
  ],
  link: null,
  picture: null,
  ...change,
})

export const prototypes: Prototype[] = [
  prototype('beds'),
  prototype('gate', { status: 'waiting', picture: 'a'.repeat(40) }),
  prototype('pond', { status: 'unknown', evidence: '', link: 'https://example.com/pond' }),
  prototype('shed', {
    project: 'unknown',
    place: null,
    status: 'replaced',
    lastDate: '2025-11-20',
  }),
]

export const page = `<!doctype html><title>Beds</title><button onclick="this.textContent='Watered'">Water</button><script>try{parent.document.title='escaped'}catch{}</script>`
