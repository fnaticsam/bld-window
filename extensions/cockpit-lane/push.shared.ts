export const pushPrompt = `Time for a push. Are we moving as fast as we can?
- Start everything that can run now, side by side, with one helper for each separate piece.
- Do not wait for me where you do not have to: take the sensible choice and tell me.
- What needs my yes still needs it.
Then answer in a few short lines: what you just started, what is really blocked and by what, and the one thing I could do to speed it up.`

export const isPush = (text: string | undefined) => text?.trim() === pushPrompt
