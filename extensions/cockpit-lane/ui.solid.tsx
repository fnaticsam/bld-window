/**
 * Closing a lane: `closing.set` opens the box that asks first, which `LaneCloser` shows once for the whole page, and
 * `canClose` says whether a lane in this state may be offered it, and `useCloses` whether lanes can be closed here at all.
 */
export { LaneCloser } from './close.solid.tsx'
/**
 * Starting a lane: `NewLaneButton` opens the box, which this extension shows itself, and is not there while lanes cannot
 * be started from here. `NewLaneLine` says what became of the start this device made last, until that is over.
 */
export { NewLaneButton, NewLaneLine } from './new-lane.solid.tsx'
/** One lane's chat with its message box, without the bar above it, to show inside another page. */
export { LaneChat } from './lane.solid.tsx'
/** Reads one picture of a chat, after those of its lane asked for before it, unless `isWanted` says no by then; what it read last stays in the page for a while. */
export { readInTurn } from './chat-picture.solid.tsx'
/**
 * The files of a message box, for a box of another page: `laneFilesUntil` stores them until `gone`, and names those it `lost`
 * by then; `partsOf` splits a draft into its words and stored files; `dropRemoved` deletes those an edit took out;
 * `isPictureFile` says whether a file is a picture.
 */
export { dropRemoved, isPictureFile, laneFilesUntil, partsOf } from './attach.web.ts'
export { canClose, closing, idleFor, useCloses } from './closing.web.ts'
/**
 * Opening a closed lane again: `ReopenButton` asks once and then only checks, `ReopenNote` says what became of it, and
 * `useReopenings` gives the same by record, wherever it was pressed. `onOpened` gets the lane only while the page the
 * press was made on is still open.
 */
export { ReopenButton, ReopenNote, useReopenings } from './reopen.solid.tsx'
export { closedAgain, reopenings } from './reopening.web.ts'

/**
 * What a conversation of another project's BLD instance does, in the words its own sidebar uses, so that the cockpit's
 * sidebar and chat never differ. All read the result of `WorkAction`: `openWork` is its work, `oldOf` its freshness when
 * that is old, `ultimateDoes` and `landerDoes` the word and state of the standing agents, `ultimateLaneState` the same as
 * a lane's state, `branchState` a branch's label and tone, `submissionOf` what a conversation has with the Lander, `helperState` and `helperWord` a helper's.
 */
export {
  branchState,
  helperState,
  helperWord,
  landerDoes,
  oldOf,
  openWork,
  submissionOf,
  ultimateDoes,
  ultimateLaneState,
} from './doing.web.ts'
export type { WorkRead } from './doing.web.ts'
