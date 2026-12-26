#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { installList } from './godot.js'
import { createHttp } from './http.js'
import { buildList } from './list.js'
import { createMcp } from './mcp.js'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string', default: '8765' }, stdio: { type: 'boolean', default: false } },
})
const [command, list, ...only] = positionals
if (command === 'build' && list) {
  // One JSON object per asset, as each is done.
  const results = await buildList(list, only.length ? only : undefined, (result) => console.log(JSON.stringify(result)))
  process.exitCode = results.some((result) => result.error) ? 1 : 0
} else if (command === 'godot' && list) {
  const results = await installList(list, only.length ? only : undefined)
  for (const result of results) console.log(JSON.stringify(result))
  process.exitCode = results.some((result) => result.error) ? 1 : 0
} else if (command) {
  console.error('Usage: treegen-mcp [--port 8765 | --stdio]\n       treegen-mcp build assets.json [name ...]\n       treegen-mcp godot assets.json [name ...]')
  process.exitCode = 1
} else if (values.stdio) await createMcp(version).connect(new StdioServerTransport())
else {
  const server = createHttp(version, (message) => console.error(message))
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${values.port} is in use. Try --port` : error.message)
    process.exit(1)
  })
  // Only this computer can connect.
  server.listen(Number(values.port), '127.0.0.1', () => {
    const { port } = server.address()
    console.log(`TreeGen server on http://127.0.0.1:${port} (MCP at /mcp)`)
  })
}
