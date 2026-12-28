import type { JsonValue } from '@earendil-works/chord/json'

export const helpCommands = { check: 'bld check', answersOn: 'bld answers on' }
const wrong = `cockpit.helpCommands is not used, because it must look like ${JSON.stringify(helpCommands)}. Correct it in the cockpit project .ultimate/settings.json.`

let hasTold = false

export function helpCommand(
  setting: JsonValue | undefined,
  name: keyof typeof helpCommands,
  notice: (message: string) => void,
) {
  const given = setting ?? {}
  const isRight =
    typeof given === 'object' &&
    !Array.isArray(given) &&
    Object.entries(given).every(
      ([key, command]) => key in helpCommands && typeof command === 'string' && command.trim(),
    )
  if (!isRight && !hasTold) notice(wrong)
  hasTold = !isRight
  return isRight ? { ...helpCommands, ...given }[name] : helpCommands[name]
}
