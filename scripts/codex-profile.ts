import { homedir } from 'node:os'
import { lockProfile } from '../server/codex-profile.ts'

const [command, name, extra] = process.argv.slice(2)
if ((command !== 'login' && command !== 'logout') || !name || extra !== undefined) {
  throw new Error('Usage: node scripts/codex-profile.ts login|logout NAME')
}
const { runtime, release } = await lockProfile(process.env.ULTIMATE_USER_HOME ?? homedir(), name)
try {
  if (command === 'logout') {
    await runtime.logout('openai-codex')
    console.log(`Signed out of Codex profile ${name}.`)
  } else {
    await runtime.login('openai-codex', 'oauth', {
      async prompt(prompt) {
        if (
          prompt.type === 'select' &&
          prompt.options.some((option) => option.id === 'device_code')
        ) {
          return 'device_code'
        }
        throw new Error('Device login unavailable')
      },
      notify(event) {
        if (event.type === 'device_code') {
          console.log(`Open ${event.verificationUri} and enter ${event.userCode}.`)
        }
      },
    })
    console.log(`Signed in to Codex profile ${name}.`)
  }
} catch {
  console.error(
    `Codex ${command} failed. Check profile permissions and retry with node scripts/codex-profile.ts ${command} ${name}.`,
  )
  process.exitCode = 1
} finally {
  try {
    await runtime.settleCredentialWrites()
  } finally {
    await release()
  }
}
