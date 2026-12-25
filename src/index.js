#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createServer } from './server.js'
import { Studio } from './studio.js'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
// Standard output belongs to the protocol.
const studio = new Studio((message) => console.error('[treegen-mcp] ' + message))
const server = createServer(studio, version)

let closing
const stop = () => (closing ??= studio.close().finally(() => process.exit(0)))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.stdin.on('end', stop)
process.stdin.on('close', stop)
await server.connect(new StdioServerTransport())
