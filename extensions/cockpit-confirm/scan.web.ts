import { isAborted } from '../../lib/errors.shared.ts'
import type { Confirmation, Prepared, Statement } from './refs.ts'
import { challengeOf, fromBase64url, toBase64url } from './statement.shared.ts'

export const canScan = () => typeof PublicKeyCredential === 'function'

export async function isWhatWasAsked(
  { statement, challenge, credentials }: Prepared,
  asked: Partial<Statement>,
) {
  const asAsked = (Object.keys(asked) as (keyof Statement)[]).every(
    (name) => statement[name] === asked[name],
  )
  return asAsked && credentials.length > 0 && (await challengeOf(statement)) === challenge
}

export async function scanWithinTap(
  { statement, challenge, rp, credentials }: Prepared,
  signal: AbortSignal,
): Promise<Confirmation | { problem: 'closed' | 'cancelled' | 'other site' }> {
  try {
    const credential = await navigator.credentials.get({
      signal,
      publicKey: {
        challenge: fromBase64url(challenge),
        rpId: rp,
        userVerification: 'required',
        timeout: 120_000,
        allowCredentials: credentials.map(({ id, transports }) => ({
          type: 'public-key',
          id: fromBase64url(id),
          transports: transports as AuthenticatorTransport[],
        })),
      },
    })
    if (!(credential instanceof PublicKeyCredential)) return { problem: 'cancelled' }
    const response = credential.response as AuthenticatorAssertionResponse
    return {
      v: 1,
      id: statement.id,
      issued: statement.issued,
      expires: statement.expires,
      credential: toBase64url(credential.rawId),
      authenticatorData: toBase64url(response.authenticatorData),
      clientDataJSON: toBase64url(response.clientDataJSON),
      signature: toBase64url(response.signature),
    }
  } catch (error) {
    if (isAborted(error)) return { problem: 'closed' }
    if (error instanceof DOMException && error.name === 'SecurityError')
      return { problem: 'other site' }
    return { problem: 'cancelled' }
  }
}
