import { createReadStream, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'

// Serves the Expo web export (a directory with index.html, `_expo/` and `assets/`) from the same origin as the API, so the browser app
// needs no CORS and can use window.location.origin as its API base. Registered only when WAYMARK_WEB_DIR is set.

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
}

// Paths the server owns. An unknown path under one of them stays a JSON 404 and never falls back to the web app.
const reserved = ['/api', '/health', '/.well-known', '/calendar']

// Files whose names carry a content hash (Expo writes them under `_expo/static` and `assets`) never change, so browsers may keep them.
const immutable = /^\/(_expo\/static|assets)\//

export type WebApp = {
  // Whether the path belongs to the web app: a GET or HEAD for something outside the server's own paths.
  handles(req: FastifyRequest): boolean
  // Sends the file for the path, or index.html for a route of the app. Returns false when it is a missing file (404 for the caller).
  send(req: FastifyRequest, reply: FastifyReply, pathname?: string): boolean
  // Always index.html: for the app's own routes that share a path with a server page (`/trips/{id}?web=1`).
  index(req: FastifyRequest, reply: FastifyReply): FastifyReply
}

function fileAt(root: string, pathname: string): { path: string; size: number; mtimeMs: number } | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null
  const path = resolve(join(root, decoded))
  if (path !== root && !path.startsWith(root + sep)) return null
  try {
    let stat = statSync(path)
    let found = path
    if (stat.isDirectory()) {
      found = join(path, 'index.html')
      stat = statSync(found)
    }
    return stat.isFile() ? { path: found, size: stat.size, mtimeMs: stat.mtimeMs } : null
  } catch {
    return null
  }
}

export function createWebApp(directory: string): WebApp {
  const root = resolve(directory)
  if (!fileAt(root, '/index.html')) throw new Error('WAYMARK_WEB_DIR must be a directory that contains index.html: ' + root)

  function respond(req: FastifyRequest, reply: FastifyReply, file: NonNullable<ReturnType<typeof fileAt>>, pathname: string): FastifyReply {
    const etag = `W/"${file.size.toString(16)}-${Math.floor(file.mtimeMs).toString(16)}"`
    reply.header('ETag', etag).header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', immutable.test(pathname) ? 'public, max-age=31536000, immutable' : 'no-cache')
    if (req.headers['if-none-match'] === etag) return reply.code(304).send()
    reply.type(contentTypes[extname(file.path).toLowerCase()] ?? 'application/octet-stream').header('Content-Length', file.size)
    return req.method === 'HEAD' ? reply.send() : reply.send(createReadStream(file.path))
  }

  return {
    handles(req) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return false
      const path = req.url.split('?')[0]!
      return !reserved.some(prefix => path === prefix || path.startsWith(prefix + '/'))
    },
    send(req, reply, pathname = req.url.split('?')[0]!) {
      const file = fileAt(root, pathname)
      if (file) {
        respond(req, reply, file, pathname)
        return true
      }
      // A path with a file extension is a missing file, not a route of the app.
      if (extname(pathname)) return false
      respond(req, reply, fileAt(root, '/index.html')!, '/index.html')
      return true
    },
    index(req, reply) {
      return respond(req, reply, fileAt(root, '/index.html')!, '/index.html')
    },
  }
}
