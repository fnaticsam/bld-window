const actorBytes = 256

export function actorOf(login: string | undefined) {
  const actor = `ultimate:${login}`
  if (!login?.trim() || /\p{Cc}/u.test(login) || Buffer.byteLength(actor) > actorBytes)
    throw new Error('Open the cockpit signed in with your own login to answer or send.')
  return actor
}
