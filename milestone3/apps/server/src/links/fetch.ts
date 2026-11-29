import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { isPublicAddress } from './address.js'

// A fetcher for pages that a chat member linked. The server runs on a public host, so every request is made so that it can only
// reach the public internet:
//  - the URL must be http or https on the default port, with no user name or password;
//  - the host name is resolved by `safeLookup`, which node calls for the very connection it is about to open. Every address the
//    name resolves to must be public, and the socket connects to one of those addresses, so a name that answers with a public
//    address to a check and a private one to the connection (DNS rebinding) cannot exist: there is no separate check;
//  - an IP address written in the URL never reaches DNS, so it is checked up front;
//  - redirects are followed here, one hop at a time, and each hop goes through all of the above again.
// No cookies, no credentials and no identifying headers are ever sent.

export type FetchFailure = 'blocked_url' | 'blocked_address' | 'host_not_allowed' | 'dns' | 'timeout' | 'network' | 'http'
  | 'content_type' | 'too_many_redirects' | 'bad_redirect' | 'unsupported_encoding'

export class LinkFetchError extends Error {
  constructor(readonly reason: FetchFailure, readonly status?: number) {
    super(`The link could not be fetched (${reason}${status ? ' ' + status : ''}).`)
  }
}

export type FetchedPage = {
  // The URL of the last response, after redirects.
  url: string
  status: number
  contentType: string
  text: string
  // The body was longer than `maxBytes`: `text` is its start.
  truncated: boolean
}

export type FetchOptions = {
  // Which bodies to read: 'html' (text/html and xhtml), 'json' (application/json and +json), or 'none' to follow redirects only.
  accept?: 'html' | 'json' | 'none'
  // Redirect hops to follow. Default 3.
  maxRedirects?: number
  // Every hop, the first URL included, must pass this. Used to keep a short-link lookup on Google's hosts.
  allowHost?: (url: URL) => boolean
  signal?: AbortSignal
  // For the whole request including its redirects. Default 8 s.
  timeoutMs?: number
  // Default 512 KiB.
  maxBytes?: number
}

export type LinkFetcher = (url: string, options?: FetchOptions) => Promise<FetchedPage>

export type Resolve = (hostname: string) => Promise<{ address: string; family: number }[]>
type LookupCallback = (error: Error | null, address?: string | { address: string; family: number }[], family?: number) => void
export type LookupFunction = (hostname: string, options: unknown, callback: LookupCallback) => void

export type RawRequest = {
  url: URL
  headers: Record<string, string>
  lookup: LookupFunction
  signal: AbortSignal
  maxBytes: number
  // Asked once the headers are in: false skips the body (a redirect, or a type nobody wants).
  wantBody(status: number, headers: IncomingHttpHeaders): boolean
}
export type RawResponse = { status: number; headers: IncomingHttpHeaders; body: Uint8Array; truncated: boolean }
export type Transport = (request: RawRequest) => Promise<RawResponse>

export const defaultUserAgent = 'Mozilla/5.0 (compatible; LinkPreview/1.0)'
const defaultMaxBytes = 512 * 1024
const defaultTimeoutMs = 8000
const privateSuffixes = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa']

/** Throws unless this URL is one that may be fetched at all. Hosts that are names are checked again, address by address, at connect time. */
export function checkTarget(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LinkFetchError('blocked_url')
  if (url.username || url.password) throw new LinkFetchError('blocked_url')
  // The URL parser drops the scheme's own default port, so any port left is a different one.
  if (url.port) throw new LinkFetchError('blocked_url')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host || host.length > 253) throw new LinkFetchError('blocked_url')
  if (isIP(host.replace(/^\[|\]$/g, ''))) {
    if (!isPublicAddress(host)) throw new LinkFetchError('blocked_address')
    return
  }
  if (host === 'localhost' || !host.includes('.') || privateSuffixes.some(suffix => host.endsWith(suffix))) throw new LinkFetchError('blocked_url')
}

const defaultResolve: Resolve = hostname => dnsLookup(hostname, { all: true, verbatim: true })

/**
 * The lookup the socket uses instead of the system one. It refuses a name when any of its addresses is not public, and hands node only
 * addresses that were checked. `onBlocked` is told when it refused one, since node may reword the error on its way out.
 */
export function safeLookup(resolve: Resolve, onBlocked: () => void = () => {}): LookupFunction {
  return (hostname, options, callback) => {
    const wanted = typeof options === 'number' ? { family: options } : (options ?? {}) as { family?: number | string; all?: boolean }
    const family = wanted.family === 'IPv4' ? 4 : wanted.family === 'IPv6' ? 6 : Number(wanted.family) || 0
    resolve(hostname).then(addresses => {
      if (!addresses.length) return new LinkFetchError('dns')
      if (addresses.some(item => !isPublicAddress(item.address))) {
        onBlocked()
        return new LinkFetchError('blocked_address')
      }
      const usable = family === 4 || family === 6 ? addresses.filter(item => item.family === family) : addresses
      return usable.length ? usable : new LinkFetchError('dns')
    }, () => new LinkFetchError('dns')).then(result => {
      if (result instanceof Error) callback(result)
      else if (wanted.all) callback(null, result.map(item => ({ address: item.address, family: item.family })))
      else callback(null, result[0].address, result[0].family)
    })
  }
}

function decoderFor(contentType: string, head: Uint8Array): TextDecoder {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]
  const sniffed = fromHeader ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(Buffer.from(head.subarray(0, 2048)).toString('latin1'))?.[1]
  try {
    return new TextDecoder(sniffed ?? 'utf-8')
  } catch {
    return new TextDecoder('utf-8')
  }
}

async function readBody(stream: Readable, maxBytes: number): Promise<{ body: Uint8Array; truncated: boolean }> {
  const chunks: Buffer[] = []
  let total = 0
  let truncated = false
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    total += chunk.length
    if (total >= maxBytes) {
      chunks.push(chunk.subarray(0, chunk.length - (total - maxBytes)))
      truncated = total > maxBytes
      break
    }
    chunks.push(chunk)
  }
  return { body: Buffer.concat(chunks), truncated }
}

/** The real transport: node's own http(s) client with the validating lookup. */
export const nodeTransport: Transport = request => new Promise((resolve, reject) => {
  const { url } = request
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest
  const req = send({
    protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || undefined, path: url.pathname + url.search, method: 'GET',
    headers: request.headers, lookup: request.lookup as never, agent: false, signal: request.signal,
  }, res => {
    const status = res.statusCode ?? 0
    if (!request.wantBody(status, res.headers)) {
      res.destroy()
      resolve({ status, headers: res.headers, body: new Uint8Array(), truncated: false })
      return
    }
    let stream: Readable = res
    const encoding = String(res.headers['content-encoding'] ?? '').trim().toLowerCase()
    if (encoding && encoding !== 'identity') {
      const decoder = encoding === 'gzip' || encoding === 'x-gzip' ? createGunzip() : encoding === 'deflate' ? createInflate()
        : encoding === 'br' ? createBrotliDecompress() : null
      if (!decoder) {
        res.destroy()
        reject(new LinkFetchError('unsupported_encoding'))
        return
      }
      res.on('error', error => decoder.destroy(error))
      stream = res.pipe(decoder)
    }
    readBody(stream, request.maxBytes).then(({ body, truncated }) => resolve({ status, headers: res.headers, body, truncated }), reject)
      .finally(() => { stream.destroy(); res.destroy() })
  })
  req.on('error', reject)
  req.end()
})

const redirects = new Set([301, 302, 303, 307, 308])
const typesFor = { html: /^(text\/html|application\/xhtml\+xml)\b/i, json: /^(application\/json|[\w.+-]+\/[\w.+-]*\+json)\b/i }

export function createLinkFetcher({ resolve = defaultResolve, transport = nodeTransport, userAgent = defaultUserAgent }: {
  resolve?: Resolve; transport?: Transport; userAgent?: string
} = {}): LinkFetcher {
  async function follow(input: string, options: FetchOptions, signal: AbortSignal): Promise<FetchedPage> {
    const { accept = 'html', maxRedirects = 3, maxBytes = defaultMaxBytes } = options
    let current: URL
    try {
      current = new URL(input)
    } catch {
      throw new LinkFetchError('blocked_url')
    }
    for (let hop = 0; ; hop++) {
      checkTarget(current)
      if (options.allowHost && !options.allowHost(current)) throw new LinkFetchError('host_not_allowed')
      let blocked = false
      let response: RawResponse
      try {
        response = await transport({
          url: current, signal, maxBytes, lookup: safeLookup(resolve, () => { blocked = true }),
          headers: {
            'user-agent': userAgent, 'accept-language': 'en;q=0.8', 'accept-encoding': 'gzip, deflate, br',
            accept: accept === 'json' ? 'application/json' : 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          },
          wantBody: (status, headers) => accept !== 'none' && status >= 200 && status < 300
            && typesFor[accept].test(String(headers['content-type'] ?? '')),
        })
      } catch (error) {
        if (error instanceof LinkFetchError) throw error
        if (blocked) throw new LinkFetchError('blocked_address')
        throw new LinkFetchError(signal.aborted ? 'timeout' : 'network')
      }
      const { status, headers } = response
      if (redirects.has(status)) {
        const location = String(headers.location ?? '')
        if (!location) throw new LinkFetchError('bad_redirect')
        if (hop >= maxRedirects) throw new LinkFetchError('too_many_redirects')
        try {
          current = new URL(location, current)
        } catch {
          throw new LinkFetchError('bad_redirect')
        }
        continue
      }
      const contentType = String(headers['content-type'] ?? '')
      if (accept !== 'none') {
        if (status < 200 || status >= 300) throw new LinkFetchError('http', status)
        if (!typesFor[accept].test(contentType)) throw new LinkFetchError('content_type')
      }
      return {
        url: current.href, status, contentType, truncated: response.truncated,
        text: response.body.length ? decoderFor(contentType, response.body).decode(response.body) : '',
      }
    }
  }

  return async (input, options = {}) => {
    // A timer of our own rather than AbortSignal.timeout, which does not keep the process alive to fire.
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), options.timeoutMs ?? defaultTimeoutMs)
    const signal = AbortSignal.any([deadline.signal, ...(options.signal ? [options.signal] : [])])
    try {
      return await follow(input, options, signal)
    } finally {
      clearTimeout(timer)
    }
  }
}
