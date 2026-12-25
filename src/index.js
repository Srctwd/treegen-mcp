#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createHttp } from './http.js'
import { createMcp } from './mcp.js'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const { values } = parseArgs({
  options: { port: { type: 'string', default: '8765' }, stdio: { type: 'boolean', default: false } },
})
if (values.stdio) await createMcp(version).connect(new StdioServerTransport())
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
