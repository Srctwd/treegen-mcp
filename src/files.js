// Every file the server reads or writes on an agent's behalf goes through here.
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, extname, resolve } from 'node:path'

const recipeLimit = 3 * 1048576

export function locate(path) {
  if (path === '~' || path.startsWith('~/')) path = homedir() + path.slice(1)
  return resolve(process.env.TREEGEN_OUTPUT_DIR ?? process.cwd(), path)
}
function checkExtension(file, extension) {
  if (extname(file).toLowerCase() !== extension) throw Error(`Path must end in ${extension}: ${file}`)
}
// Resolves an output path, before any slow work is done for it.
export async function target(path, extension, overwrite) {
  const file = locate(path)
  checkExtension(file, extension)
  const exists = await access(file).then(() => true, () => false)
  if (exists && !overwrite) throw Error(`${file} already exists. Pass overwrite: true to replace it`)
  return { file, flag: overwrite ? 'w' : 'wx' }
}
export async function save({ file, flag }, data) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, data, { flag })
  return file
}
export async function readRecipe(path) {
  const file = locate(path)
  checkExtension(file, '.json')
  if ((await stat(file)).size > recipeLimit) throw Error('Recipe is larger than 3 MiB')
  let recipe
  try {
    recipe = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) throw Error(`${file} is not valid JSON`)
    throw error
  }
  return checkRecipe(recipe)
}
export function checkRecipe(recipe) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe) || typeof recipe.species !== 'string')
    throw Error('Expected a TreeGen plant recipe with a species')
  if (recipe.kind !== undefined && recipe.kind !== 'treegen-plant')
    throw Error(`Only plant recipes are supported here, not ${recipe.kind}`)
  return recipe
}
export async function readGlb(path) {
  const file = locate(path)
  checkExtension(file, '.glb')
  return readFile(file)
}
