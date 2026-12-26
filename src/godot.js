// Installs the plants of an asset list in the Godot project around it. Works
// with any project: everything it needs comes from the list and project.godot.
import { execFile } from 'node:child_process'
import { access, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { locate, readGlb, readJson, save } from './files.js'
import { baseColours, materialsOf } from './glb.js'
import { buildList, readPlant } from './list.js'
import { exportModel } from './plants.js'

const script = fileURLToPath(new URL('godot.gd', import.meta.url))
const exists = (path) => access(path).then(() => true, () => false)

async function findProject(folder) {
  for (let at = folder; ; at = dirname(at)) {
    if (await exists(join(at, 'project.godot'))) return at
    if (dirname(at) === at) throw Error(`No project.godot in ${folder} or above it. Keep the list inside the Godot project`)
  }
}

function run(args) {
  const godot = process.env.GODOT || 'godot'
  return new Promise((done, fail) =>
    execFile(godot, ['--headless', ...args], { timeout: 900_000, maxBuffer: 1 << 26 },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT') fail(Error(`Cannot run "${godot}". Put Godot 4.3 or later on PATH, or set GODOT to its file`))
        else if (error) fail(Error(`Godot failed: ${(stderr || error.message).slice(-800)}`))
        else done(stdout)
      }),
  )
}

// Paths in Godot's form. Refuses anything outside the project.
function paths(project) {
  const toRes = (file) => {
    const path = relative(project, file)
    if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path)) throw Error(`${file} is outside the Godot project`)
    return 'res://' + path.split(sep).join('/')
  }
  const toFile = (path) => {
    if (typeof path !== 'string' || !path.startsWith('res://')) throw Error(`Expected a res:// path, not ${path}`)
    const file = resolve(project, path.slice(6))
    toRes(file)
    return file
  }
  return { toRes, toFile }
}

// The end of a shared material's name. Bark collars are drawn with the bark.
const slot = (name) => (name === 'Bark collars' ? 'bark' : name.toLowerCase().replace(/\W+/g, '_'))

// Makes the shared materials that do not exist yet from the plant's own textures.
async function makeMaterials(links, plant, folders, { toRes, toFile }) {
  const missing = {}
  for (const [name, path] of Object.entries(links)) if (!(await exists(toFile(path)))) missing[name] = path
  const made = { materials: [], textures: [] }
  if (!Object.keys(missing).length) return made
  const { data } = await exportModel(plant, 'glb')
  const images = baseColours(data)
  for (const material of materialsOf(data)) {
    const path = missing[material.name]
    if (!path || made.materials.includes(path) || !images[material.name]) continue
    const name = basename(path, '.tres')
    const image = join(toFile(folders.textures), name + '.png')
    if (!(await exists(image))) {
      await save({ file: image, flag: 'wx' }, images[material.name])
      made.textures.push(toRes(image))
    }
    const cutout = material.alphaMode === 'MASK'
      ? `transparency = 2\nalpha_scissor_threshold = ${+(material.alphaCutoff ?? 0.5).toFixed(3)}\nalpha_antialiasing_mode = 0\n`
      : ''
    await save({ file: toFile(path), flag: 'wx' }, `[gd_resource type="StandardMaterial3D" format=3]

[ext_resource type="Texture2D" path="${toRes(image)}" id="1_tex"]

[resource]
resource_name = "${name}"
${cutout}cull_mode = 2
vertex_color_use_as_albedo = true
albedo_texture = ExtResource("1_tex")
`)
    made.materials.push(path)
  }
  const still = Object.values(missing).filter((path) => !made.materials.includes(path))
  if (still.length) throw Error('No texture to make ' + [...new Set(still)].join(', '))
  return made
}

function checkEntry(name, { file, materials, textures }, { toRes }, folder) {
  if (!/^[\w -]+$/.test(name)) throw Error('Use only letters, digits, spaces, _ and - in the name')
  if (typeof file !== 'string' || extname(file).toLowerCase() !== '.glb') throw Error('file must end in .glb')
  toRes(resolve(folder, file))
  if (materials === undefined) {
    if (textures === false) throw Error('Without textures, the plant needs "materials"')
  } else if (!/^\w+$/.test(materials)) throw Error('materials must be a name such as english_oak')
  else if (textures !== false) throw Error('With "materials", also set "textures": false')
}

export async function installList(path, only) {
  const folder = dirname(locate(path))
  const list = await readJson(path)
  const project = await findProject(folder)
  const place = paths(project)
  const materials = list.godot?.materials ?? 'res://materials'
  const folders = { materials, textures: list.godot?.textures ?? materials }
  Object.values(folders).forEach(place.toFile)
  const textureImport = list.godot?.texture_import ?? {}
  if (typeof textureImport !== 'object' || Array.isArray(textureImport)) throw Error('texture_import must be an object')

  await run(['--version'])

  // Find mistakes in the list before the slow work.
  const refused = {}
  for (const name of only ?? Object.keys(list.assets ?? {}))
    if (Object.hasOwn(list.assets ?? {}, name))
      try {
        checkEntry(name, list.assets[name] ?? {}, place, folder)
      } catch (error) {
        refused[name] = error.message
      }
  const wanted = (only ?? Object.keys(list.assets ?? {})).filter((name) => !refused[name])
  const results = [
    ...Object.entries(refused).map(([name, error]) => ({ name, error })),
    ...(await buildList(path, wanted)),
  ]
  const jobs = { texture_import: { 'mipmaps/generate': true, ...textureImport }, textures: [], scenes: [] }
  const installed = new Map()
  for (const result of results) {
    if (result.error) continue
    try {
      const entry = list.assets[result.name]
      const links = {}
      if (entry.materials) {
        for (const { name } of materialsOf(await readGlb(result.file)))
          links[name] = `${folders.materials.replace(/\/+$/, '')}/${entry.materials}_${slot(name)}.tres`
        const made = await makeMaterials(links, await readPlant(entry.plant, folder), folders, place)
        jobs.textures.push(...made.textures)
        if (made.materials.length) result.new_materials = made.materials
      }
      const model = place.toRes(result.file)
      const file = join(dirname(result.file), result.name + '.tscn')
      // An existing scene may have been changed by hand, so it is kept.
      if (!(await exists(file))) {
        await save({ file, flag: 'wx' }, `[gd_scene format=3]

[ext_resource type="PackedScene" path="${model}" id="1_model"]

[node name="${result.name}" instance=ExtResource("1_model")]
`)
        result.new_scene = true
      }
      result.scene = place.toRes(file)
      jobs.scenes.push({ scene: result.scene, model, links })
      installed.set(result.scene, result)
    } catch (error) {
      result.error = error.message
    }
  }
  if (!jobs.scenes.length) return results

  const temporary = await mkdtemp(join(tmpdir(), 'treegen-'))
  try {
    const file = join(temporary, 'jobs.json')
    await writeFile(file, JSON.stringify(jobs))
    const step = async () => {
      await run(['--path', project, '--import'])
      const output = await run(['--path', project, '-s', script, '--', file])
      return output.split('\n').filter((line) => line.startsWith('TREEGEN ')).map((line) => JSON.parse(line.slice(8)))
    }
    let checks = await step()
    const unknown = [...new Set(checks.filter((c) => c.unknown).map((c) => c.unknown))]
    const changed = checks.find((c) => c.changed)?.changed
    if (changed) {
      // Godot compares times in whole seconds, so an edit made right after an
      // import would go unnoticed. The import sets the time again.
      const later = new Date(Date.now() + 2000)
      for (const path of changed) await utimes(place.toFile(path) + '.import', later, later)
      checks = await step()
    }
    for (const [scene, result] of installed) {
      const check = checks.find((c) => c.scene === scene)
      if (!check?.ok) result.error = `Godot could not load ${scene}`
      else if (check.triangles !== result.triangles)
        result.error = `Godot shows ${check.triangles} triangles, expected ${result.triangles}`
      else if (unknown.length) result.error = 'Godot has no texture import setting ' + unknown.join(', ')
      else if (check.untextured.length) result.error = 'No texture in Godot on: ' + check.untextured.join(', ')
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  return results
}
