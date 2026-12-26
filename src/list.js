// An asset list names every plant a project uses, so that all of them can be
// rebuilt at once. Fields it does not know are left for the project's tools.
import { readFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { locate, readJson, readRecipe, save } from './files.js'
import { exportModel, formats } from './plants.js'

const plain = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// A plant from a list, with the recipe files it names read in.
export async function readPlant(plant, folder) {
  const request = { ...plant }
  for (const key of ['recipe', 'dress_as'])
    if (typeof request[key] === 'string' && (key === 'recipe' || /\.json$/i.test(request[key])))
      request[key] = await readRecipe(resolve(folder, request[key]))
  return request
}

async function buildAsset(name, { file, textures, plant }, folder) {
  if (typeof file !== 'string' || !plain(plant)) throw Error('An asset needs a file and a plant')
  const format = Object.keys(formats).find((key) => formats[key][0] === extname(file).toLowerCase())
  if (!format) throw Error(`Unknown model type: ${file}`)
  const { data, info } = await exportModel(await readPlant(plant, folder), format, { textures })
  const path = resolve(folder, file)
  const before = await readFile(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  const status = !before ? 'created' : before.equals(data) ? 'unchanged' : 'updated'
  if (status !== 'unchanged') await save({ file: path, flag: 'w' }, data)
  return { name, status, file: path, bytes: data.length, ...info }
}

export async function buildList(path, only, report = () => {}) {
  const list = await readJson(path)
  if (!plain(list?.assets)) throw Error('An asset list needs an "assets" object')
  const names = only ?? Object.keys(list.assets)
  const unknown = names.filter((name) => !Object.hasOwn(list.assets, name))
  if (unknown.length) throw Error('Not in the list: ' + unknown.join(', '))
  const results = []
  for (const name of names) {
    // One broken plant should not stop the others.
    const result = await buildAsset(name, list.assets[name], dirname(locate(path))).catch((error) => ({
      name,
      error: error.message,
    }))
    report(result)
    results.push(result)
  }
  return results
}
