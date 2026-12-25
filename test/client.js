// Shared by the end-to-end tests. Runs the real server over stdio with a real browser. Needs Chrome, and a
// network connection the first time.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

let client, dir
export async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 300_000 })
  const body = result.content.find((c) => c.type === 'text').text
  if (result.isError) throw Error(body)
  const image = result.content.find((c) => c.type === 'image')
  return { ...(Array.isArray(JSON.parse(body)) ? { list: JSON.parse(body) } : JSON.parse(body)), image }
}
export const png = async (name, { image }) => {
  const data = Buffer.from(image.data, 'base64')
  assert.equal(data.readUInt32BE(0), 0x89504e47)
  assert.ok(data.length > 20_000, 'picture looks empty')
  await writeFile(join(process.env.SHOTS ?? dir, name), data)
}
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'treegen-e2e-'))
  client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [new URL('../src/index.js', import.meta.url).pathname],
      env: { ...process.env, TREEGEN_OUTPUT_DIR: dir },
      stderr: 'inherit',
    }),
  )
})
after(() => client.close())

