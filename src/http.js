// The HTTP side: plain requests for scripts, and /mcp for agents.
import { createServer } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMcp } from './mcp.js'
import * as plants from './plants.js'

const bodyLimit = 4 * 1048576
const local = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function readJson(req) {
  // Web pages cannot send this type to another site without asking first.
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? ''))
    throw new HttpError(415, 'Send JSON with Content-Type: application/json')
  const parts = []
  let size = 0
  for await (const part of req) {
    if ((size += part.length) > bodyLimit) throw new HttpError(413, 'Request is larger than 4 MiB')
    parts.push(part)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(parts).toString() || '{}')
  } catch {
    throw new HttpError(400, 'Request is not valid JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected a JSON object')
  return body
}
const number = (value) => (value === null ? undefined : Number(value))
const drawing = (value, low, high, fallback, name) => {
  if (value === undefined) return fallback
  if (!Number.isFinite(value) || value < low || value > high)
    throw RangeError(`${name} must be a number from ${low} to ${high}`)
  return value
}
const json = (value) => ({ type: 'application/json', data: JSON.stringify(value) })
const file = (type, data, info) => ({ type, data, info })

const routes = {
  'GET /': () =>
    json({ name: 'treegen-mcp', mcp: '/mcp', routes: Object.keys(routes), formats: Object.keys(plants.formats) }),
  'GET /plants': async (_, query) =>
    json(
      await plants.search({
        search: query.get('search') ?? undefined,
        kind: query.get('kind') ?? undefined,
        limit: number(query.get('limit')),
        offset: number(query.get('offset')),
      }),
    ),
  'POST /recipe': async (body) => {
    const { project, ...notes } = await plants.resolve(body)
    return json({ recipe: project, ...notes })
  },
  'POST /controls': async (body) => json(await plants.controls(body)),
  'POST /model': async ({ format = 'glb', textures = true, ...request }) => {
    const { data, info } = await plants.exportModel(request, format, { textures })
    return file(plants.formats[format][1], data, info)
  },
  'POST /preview': async ({ width, angle, ...request }) => {
    const { png, info } = await plants.preview(request, {
      width: Math.round(drawing(width, 100, 1600, 700, 'width')),
      angle: drawing(angle, -360, 360, 0, 'angle'),
    })
    return file('image/png', png, info)
  },
  'POST /compare': async ({ variants, width, angle, same_scale, ...base }) => {
    const { png, plants: list } = await plants.compare(base, variants, {
      width: Math.round(drawing(width, 300, 2400, 1500, 'width')),
      angle: drawing(angle, -360, 360, 0, 'angle'),
      same_scale: !!same_scale,
    })
    return file('image/png', png, list)
  },
}

export function createHttp(version, log = () => {}) {
  return createServer(async (req, res) => {
    const fail = (status, message) => {
      if (res.headersSent) return res.end()
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: message }))
    }
    try {
      // Agents can write files through /mcp, so keep other websites out.
      const { host = '', origin } = req.headers
      if (!local.test(host) || (origin && !local.test(origin.replace(/^https?:\/\//, ''))))
        return fail(403, 'Only local requests are accepted')
      const { pathname, searchParams } = new URL(req.url, 'http://localhost')
      if (pathname === '/mcp') {
        if (req.method !== 'POST') return fail(405, 'Use POST')
        const body = await readJson(req)
        const server = createMcp(version)
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        })
        res.on('close', () => {
          transport.close()
          server.close()
        })
        await server.connect(transport)
        return await transport.handleRequest(req, res, body)
      }
      const route = routes[`${req.method} ${pathname}`]
      if (!route) return fail(404, `Unknown route. Available: ${Object.keys(routes).join(', ')}`)
      const { type, data, info } = await route(req.method === 'POST' ? await readJson(req) : null, searchParams)
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(data),
        // What was built, next to the file itself. Kept to ASCII for the header.
        ...(info && {
          'X-Plant': JSON.stringify(info).replace(
            /[^\x20-\x7e]/g,
            (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
          ),
        }),
      })
      res.end(data)
    } catch (error) {
      const expected = error instanceof HttpError || error instanceof RangeError || error instanceof TypeError
      if (!expected) log(error.stack?.slice(-600) ?? String(error))
      fail(error.status ?? 400, error.message)
    }
  })
}
