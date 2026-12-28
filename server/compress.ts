import type { ServerResponse } from 'node:http'
import type { Writable } from 'node:stream'
import { brotliCompress, constants, createBrotliCompress } from 'node:zlib'
import type { BrotliOptions } from 'node:zlib'

const minCompressedCharacters = 1024
const halfMegabyteWindowSpansRepeatedReads = 19
const options: BrotliOptions = {
  params: {
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    [constants.BROTLI_PARAM_QUALITY]: 4,
    [constants.BROTLI_PARAM_LGWIN]: halfMegabyteWindowSpansRepeatedReads,
  },
}
const compressed = { 'Content-Encoding': 'br', Vary: 'Accept-Encoding' }

const browserOnAnotherDevice = ({ req }: ServerResponse) =>
  /\bbr\b/.test(req.headers['accept-encoding'] ?? '')

export function sendJson(response: ServerResponse, status: number, data: unknown) {
  const text = JSON.stringify(data)
  const send = (body: string | Buffer, headers = {}) => {
    if (response.destroyed) return
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    response.end(body)
  }
  if (text.length < minCompressedCharacters || !browserOnAnotherDevice(response)) return send(text)
  brotliCompress(text, options, (error, body) => (error ? send(text) : send(body, compressed)))
}

export function openStream(
  response: ServerResponse,
  headers: Record<string, string>,
): Pick<Writable, 'write' | 'end'> {
  if (!browserOnAnotherDevice(response)) {
    response.writeHead(200, headers)
    return response
  }
  response.writeHead(200, { ...headers, ...compressed })
  const stream = createBrotliCompress({ ...options, flush: constants.BROTLI_OPERATION_FLUSH })
  stream.pipe(response)
  response.once('close', () => stream.destroy())
  return stream
}
