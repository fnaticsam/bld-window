/** The cockpit's Design system and Plans pages in the browser. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'
import type { Freshness } from '../cockpit/refs.ts'

/**
 * One round of a prototype. `page` says whether its own page is saved where the cockpit can open it; `reason` is why
 * not, a sentence for the user, and empty when it is. `link` is where this round was published on claude.ai.
 */
export type PrototypeVersion = {
  label: string
  date: string
  page: 'saved' | 'missing'
  reason: string
  link: string | null
}

/**
 * A prototype in the catalogue; none ever leaves it. `place` is null when no place owns its project. `versions` run
 * oldest first. `link` is where it was published, opened in a new tab. `status` is `unknown` when the catalogue does
 * not say, `evidence` is what the catalogue rests it on, and `built` what was built from it. `picture` names the still
 * picture of the page it opens at, for `PictureAction`; null when none has been drawn.
 */
export type Prototype = {
  id: string
  title: string
  project: string
  place: string | null
  purpose: string
  status: 'waiting' | 'approved' | 'built' | 'replaced' | 'unknown'
  evidence: string
  built: string | null
  firstDate: string
  lastDate: string
  versions: PrototypeVersion[]
  link: string | null
  picture: string | null
}

/**
 * `null` → every prototype of every project, newest first. `unreadable` names each catalogue entry that could not be
 * read and why. `freshness` is `unavailable` when there is no catalogue to read; its `at` is when the catalogue was
 * last committed. With `checking` this is the last listing and a newer one follows in seconds; before the first one
 * its pages and pictures are missing until then.
 */
export const PrototypesAction = actionRef<
  null,
  { prototypes: Prototype[]; unreadable: string[]; freshness: Freshness; checking?: true }
>('cockpit-design', 'prototypes')

/**
 * `{ id, version, phone }` → that round's page as one document for a sandboxed frame, or why there is none. `version`
 * counts from 1 in the order of `versions`; `phone` asks for photos sized for a phone. `from` says which saved files it was made of and what is left out.
 * `tag` stands for what was saved: with it as `known` the answer is `same`, without the page, while that has not changed.
 */
export const PrototypePageAction = actionRef<
  { id: string; version: number; phone: boolean; known?: string },
  | { state: 'saved'; html: string; from: string; tag: string }
  | { state: 'same' }
  | { state: 'missing'; reason: string }
>('cockpit-design', 'page')

/** `{ name }` → the still picture of that name as base64 JPEG. A name never stands for another picture later. */
export const PictureAction = actionRef<{ name: string }, { data: string }>(
  'cockpit-design',
  'picture',
)

/** A committed document of a place's repository, under the heading its own list gives it. `about` says what it is, or is empty. */
export type DocInfo = { path: string; title: string; about: string; group: string | null }

/** `{ place }` → the documents at the repository's HEAD commit `sha`; `design` lists those of the design system. */
export const DocsAction = actionRef<
  { place: string },
  | { state: 'read'; sha: string; docs: DocInfo[]; design: DocInfo[] }
  | { state: 'missing'; reason: string }
>('cockpit-design', 'docs')

/**
 * `{ place, path }` → one listed document's Markdown at the HEAD commit `sha`, and the day it last changed. A path
 * that is not on the list is `missing`.
 */
export const DocAction = actionRef<
  { place: string; path: string },
  | { state: 'read'; sha: string; path: string; markdown: string; updated: string }
  | { state: 'missing'; reason: string }
>('cockpit-design', 'doc')

/**
 * What a design token is, which decides how it is drawn. The `glass-` kinds are the filter, border and shadow of glass;
 * `plain` is a value with no picture.
 */
export type TokenKind =
  | 'colour'
  | 'glass'
  | 'glass-blur'
  | 'glass-border'
  | 'glass-shadow'
  | 'font'
  | 'size'
  | 'space'
  | 'radius'
  | 'shadow'
  | 'ease'
  | 'duration'
  | 'plain'

/**
 * A design token, without the dashes of its name. `value` is checked: it loads nothing and stays one CSS value. A type
 * `size` has the values of its `line` height, `tracking` and `weight` when the file defines them.
 */
export type Token = {
  name: string
  value: string
  kind: TokenKind
  line?: string
  tracking?: string
  weight?: string
}
export type TokenGroup = { title: string; tokens: Token[] }

/** The design system's own document `main` with its first `headings`, and the other design documents. */
export type Inventory = { main: DocInfo | null; headings: string[]; docs: DocInfo[] }

/**
 * What a place's design system has, each null when it has none. `left` names the tokens whose value may not be used as
 * CSS. `prototype` is the id of the one drawn with these tokens, and `problems` says what could not be read and how to
 * fix it.
 */
export type SystemRead = {
  tokens: { file: string; groups: TokenGroup[]; left: string[] } | null
  inventory: Inventory | null
  prototype: string | null
  problems: string[]
}

/** `{ place }` → what its design system has at the repository's HEAD commit. */
export const SystemAction = actionRef<{ place: string }, SystemRead>('cockpit-design', 'system')

/** Whose photo it is, under which licence, and its page on Wikimedia Commons when it has one. */
export type PhotoCredit = { title: string; author: string; licence: string; link: string | null }

/** `{ place }` → the photo settings name for the place's design system as base64 JPEG, with its credit. */
export const PhotoAction = actionRef<
  { place: string },
  | { state: 'read'; data: string; credit: PhotoCredit }
  | { state: 'none' }
  | { state: 'missing'; reason: string }
>('cockpit-design', 'photo')
