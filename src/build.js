// Finds the TreeGen Studio page to run: a pinned upstream build, downloaded
// once and checked against its hash, or a local file set by TREEGEN_HTML.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const upstream = {
  version: '2.26.0',
  commit: '39400a2620d0b6c8db4d5d06a0174115b97958e3',
  sha256: 'c08185b99524b6fe31cbd5cb3037ea985d381d91afa38c095438f06dff736607',
}
const url = `https://raw.githubusercontent.com/SamG-Coder/ProcThreeTree/${upstream.commit}/index.html`
const hash = (data) => createHash('sha256').update(data).digest('hex')

export async function studioHtml(log = () => {}) {
  if (process.env.TREEGEN_HTML) return readFile(process.env.TREEGEN_HTML)
  const base =
    process.env.TREEGEN_CACHE ??
    join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'treegen-mcp')
  const file = join(base, upstream.commit + '.html')
  if (existsSync(file)) {
    const data = await readFile(file)
    if (hash(data) === upstream.sha256) return data
    log('Cached build is damaged, downloading it again')
  }
  log(`Downloading TreeGen Studio ${upstream.version} (about 50 MB, first run only)`)
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!response.ok) throw Error(`Could not download TreeGen Studio: HTTP ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (hash(data) !== upstream.sha256) throw Error('Downloaded TreeGen Studio does not match its pinned hash')
  await mkdir(base, { recursive: true })
  // Rename so that a second server never reads a half-written file.
  const partial = `${file}.${process.pid}`
  await writeFile(partial, data)
  await rename(partial, file)
  return data
}
