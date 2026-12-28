import { createServer, get } from 'node:http'
import type { IncomingMessage, RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { brotliDecompressSync, createBrotliDecompress } from 'node:zlib'
import { buffer } from 'node:stream/consumers'
import { expect, it } from 'vitest'
import { openStream, sendJson } from '../server/compress.ts'

async function ask(handle: RequestListener, accepted: string) {
  await using server = createServer(handle).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const request = get({ port, host: '127.0.0.1', headers: { 'accept-encoding': accepted } })
  const [response] = (await once(request, 'response')) as [IncomingMessage]
  const encoding = response.headers['content-encoding']
  if (response.headers['content-type'] === 'text/event-stream') {
    const [first] = await once(
      encoding === 'br' ? response.pipe(createBrotliDecompress()) : response,
      'data',
    )
    request.destroy()
    return { encoding, body: String(first) }
  }
  const body = await buffer(response)
  return { encoding, body: String(encoding === 'br' ? brotliDecompressSync(body) : body) }
}

const long = { text: 'The beds are dug. '.repeat(200) }

it('compresses a long answer only for a browser on another device', async () => {
  const answer: RequestListener = (_, response) => sendJson(response, 200, long)
  expect(await ask(answer, 'gzip, deflate, br')).toEqual({
    encoding: 'br',
    body: JSON.stringify(long),
  })
  expect(await ask(answer, 'gzip, deflate')).toEqual({
    encoding: undefined,
    body: JSON.stringify(long),
  })
})

it('sends each event of a compressed stream at once, while the stream stays open', async () => {
  const headers = { 'Content-Type': 'text/event-stream' }
  const stream: RequestListener = (_, response) => {
    openStream(response, headers).write('data: one\n\n')
  }
  expect(await ask(stream, 'br')).toEqual({ encoding: 'br', body: 'data: one\n\n' })
  expect(await ask(stream, 'gzip')).toEqual({ encoding: undefined, body: 'data: one\n\n' })
})
