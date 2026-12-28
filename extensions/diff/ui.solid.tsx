/**
 * A branch's changes drawn from data, for an extension that reads them elsewhere. `DiffHeading` is the line with the
 * target, the file count and the total `+N −M`. `ChangedFiles` lists the folded files with their lines: the caller keeps
 * which paths are `opened`, and draws each side of a changed image with `picture`, usually a `Picture`. Without
 * `commenting` and `href` it is read only and links to no editor.
 */
export { ChangedFiles, DiffHeading, Picture } from './files.solid.tsx'
export type { PictureAt } from './files.solid.tsx'
