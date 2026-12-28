type Owner = { id: string; lanes: string[] }

export const otherPlace = 'other'
export const otherLook = { id: otherPlace, title: 'Other', color: '#6b7280', tool: true as const }

export const placeOf = <T extends Owner>(places: T[], project: string | null): T | undefined =>
  places.find(({ lanes }) => project !== null && lanes.includes(project))

export const ownerOf = <T extends Owner>(places: T[], project: string | null): T | undefined =>
  placeOf(places, project) ?? places.find(({ id }) => id === otherPlace)
