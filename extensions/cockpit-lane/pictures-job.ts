export const sides = ['before', 'after'] as const
export const sizes = ['phone', 'desktop'] as const
export type Side = (typeof sides)[number]
export type Size = (typeof sizes)[number]

export type Job = { app: string; changed: string[]; before: boolean; most: number; largest: number }

export type Said =
  | { kind: 'step'; step: 'building' | 'drawing' }
  | { kind: 'covered'; ids: string[]; more: number }
  | { kind: 'picture'; id: string; side: Side; size: Size; bytes: number; cut: boolean }
  | { kind: 'compared'; id: string; size: Size; row: number | null }
  | { kind: 'noBefore' }
  | { kind: 'done' }

export const mostHigh = 16_000
export const mostWide = 1440
export const largestPicture = 8 * 1024 * 1024
