// Plants from TreeGen, without a browser. A plant is described in full by each
// request, so nothing is kept between them.
import './dom.js'
import * as treegen from '../vendor/treegen.js'
import { fitBudget } from './budget.js'
import { stripTextures } from './glb.js'
import { adjustments, dress } from './recipe.js'
import { extent, fit, render, sheet } from './render.js'

const { assetCatalog, rules } = treegen
export const formats = {
  glb: ['.glb', 'model/gltf-binary'],
  gltf: ['.gltf', 'model/gltf+json'],
  fbx: ['.fbx', 'application/octet-stream'],
  obj: ['.obj', 'text/plain'],
  usdz: ['.usdz', 'model/vnd.usdz+zip'],
  ply: ['.ply', 'application/octet-stream'],
  stl: ['.stl', 'model/stl'],
}
const plain = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// Tools of the TreeGen editor that need its window. It insists on having them.
const unused = Object.fromEntries(
  `select preview wind grass groundControls impostor forest project exportModel getShader setShader lod history`
    .split(' ')
    .map((name) => [name, () => {}]),
)
unused.themes = { state: () => ({ choices: [{ id: 'system' }] }), select() {}, set() {} }

// TreeGen's own tools check each setting against the limits of the species.
function tools(model) {
  return treegen.studioTools({
    ...unused,
    state: () => ({ model }),
    edit({ variant, ...settings }) {
      const item = asset(model.species)
      if (variant !== undefined && !item.variants.includes(variant))
        throw RangeError(`Unknown variant for ${item.name}. Choose from: ${item.variants.join(', ')}`)
      const patch = { ...settings, ...treegen.variantRecipe(item, variant) }
      if (patch.rootSite) {
        const { enabled = true, ...site } = patch.rootSite
        patch.rootSite = enabled ? { ...model.rootSite, ...site } : false
      }
      const next = rules({ ...model, ...patch })
      const nested = ['growth', 'deadStubs', 'rootSite']
      const refused = Object.keys(adjustments(patch, next)).filter((key) => !nested.includes(key))
      if (refused.length) throw RangeError('Unsupported value for ' + refused.join(', '))
      return next
    },
  })
}

// Runs one of those tools. Its "Invalid height" becomes a message that says
// what would be valid.
async function edit(model, name, changes) {
  try {
    return await tools(model).call(name, changes)
  } catch (error) {
    const key = /^Invalid (\w+)$/.exec(error.message)?.[1]
    if (!key || name !== 'treegen_edit') throw error
    const { minimum, maximum, enum: choices, type } = (await tools(model).call('treegen_controls'))[key] ?? {}
    const allowed = choices ? choices.join(', ') : minimum !== undefined ? `${minimum} to ${maximum} (${type})` : type
    throw RangeError(error.message + (allowed ? `. Allowed: ${allowed}` : ''))
  }
}

export function search({ search, kind, limit, offset } = {}) {
  return tools().call(
    'treegen_search',
    Object.fromEntries(Object.entries({ search, kind, limit, offset }).filter(([, v]) => v !== undefined)),
  )
}

function asset(name) {
  const wanted = String(name).toLowerCase()
  const item = assetCatalog.find((a) => a.name.toLowerCase() === wanted)
  if (item) return item
  const close = assetCatalog.filter((a) => a.name.toLowerCase().includes(wanted)).slice(0, 8)
  throw RangeError(
    `No plant named "${name}".` + (close.length ? ' Close matches: ' + close.map((a) => a.name).join(', ') : ''),
  )
}

function preset(name, seed, profile) {
  const species = asset(name).name
  return rules({
    species,
    leafOpacity: 1,
    detail: treegen.specimenDetail(species, profile),
    ...(seed !== undefined && { seed }),
  })
}

export function checkRecipe(recipe) {
  if (!plain(recipe) || typeof recipe.species !== 'string')
    throw TypeError('Expected a TreeGen plant recipe with a species')
  if (recipe.kind !== undefined && recipe.kind !== 'treegen-plant')
    throw TypeError(`Only plant recipes are supported, not ${recipe.kind}`)
  return recipe
}

// Turns a request into a full recipe. The steps run in this order:
// recipe or species, seed, dress_as, changes, max_triangles.
export async function resolve({ species, seed, recipe, dress_as, keep_flowers, changes, max_triangles, mesh_profile }) {
  if (!species === !recipe) throw TypeError('Give either species or recipe')
  if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed <= 999999))
    throw RangeError('seed must be a whole number from 0 to 999999')
  if (changes !== undefined && !plain(changes)) throw TypeError('changes must be an object')
  if (mesh_profile !== undefined && !['full', 'game', 'mobile'].includes(mesh_profile))
    throw RangeError('mesh_profile must be full, game or mobile')
  if (max_triangles !== undefined && !(Number.isInteger(max_triangles) && max_triangles > 0))
    throw RangeError('max_triangles must be a whole number above 0')
  let model, lod, adjusted
  if (recipe) {
    asset(checkRecipe(recipe).species)
    const { kind, version, lod: levels, ...settings } = treegen.readProject(recipe)
    model = settings
    lod = levels
    adjusted = adjustments(recipe, { ...model, kind, version })
    for (const key of ['kind', 'version']) delete adjusted[key]
    // TreeGen leaves out a full opacity, which is the default.
    if (adjusted.leafOpacity?.requested === 1) delete adjusted.leafOpacity
    if (seed !== undefined) model = rules({ ...model, seed })
  } else model = preset(species, seed, mesh_profile ?? 'game')
  if (dress_as) {
    const look = plain(dress_as) ? rules(checkRecipe(dress_as)) : preset(dress_as)
    model = rules(dress(model, look, { keepFlowers: keep_flowers }))
  }
  if (changes && Object.keys(changes).length) {
    const { growth, ...rest } = changes
    if (Object.keys(rest).length) model = await edit(model, 'treegen_edit', rest)
    if (growth) model = await edit(model, 'treegen_growth', growth)
  }
  const finish = (model) =>
    treegen.readProject(
      treegen.plantProject(model, { ...lod, profile: mesh_profile ?? lod?.profile ?? 'game' }),
    )
  let project = finish(model)
  let fitted
  if (max_triangles) {
    // Small textures make the trial builds quicker. They do not affect the mesh.
    const trial = (changes) =>
      grow({ ...finish(rules({ ...model, ...changes })), resolution: 128, barkResolution: 0 }, triangles)
    fitted = await fitBudget({
      recipe: model,
      limits: await tools(project).call('treegen_controls'),
      locked: new Set(Object.keys(changes ?? {})),
      max: max_triangles,
      count: trial,
    })
    project = finish(rules({ ...model, ...fitted }))
  }
  const some = (value) => (value && Object.keys(value).length ? value : undefined)
  return { project, adjusted: some(adjusted), fitted: some(fitted) }
}

export async function controls(request) {
  const { project } = await resolve(request)
  return tools(project).call('treegen_controls')
}

// Grows a resolved plant, hands its mesh to `use`, then frees it.
async function grow({ kind, version, lod, ...recipe }, use) {
  const tree = treegen.createTree(recipe)
  let model = tree
  try {
    const { factor } = treegen.planTreeLODs(tree, lod).levels[0]
    if (factor !== 1) model = treegen.createMeshLOD(tree, factor)
    return await use(model, tree)
  } finally {
    if (model !== tree) model.dispose()
    tree.dispose()
  }
}
const triangles = (model) => model.children.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0)

export async function build(request, use) {
  const { project, ...notes } = await resolve(request)
  return grow(project, (model, tree) => use(model, summary(project, model, notes), { tree, lod: project.lod }))
}

function summary({ species, seed, height, lod }, model, { adjusted, fitted }) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const { geometry } of model.children) {
    const { array } = geometry.attributes.position
    for (const index of geometry.index.array)
      for (let axis = 0; axis < 3; axis++) {
        const value = array[index * 3 + axis]
        if (value < min[axis]) min[axis] = value
        if (value > max[axis]) max[axis] = value
      }
  }
  const metres = (axis) => Math.round((max[axis] - min[axis]) * 100) / 100
  return {
    species, seed, height, mesh_profile: lod.profile,
    triangles: triangles(model),
    leaves: model.stats.leaves,
    size: { width: metres(0), height: metres(1), depth: metres(2) },
    ...(adjusted && { adjusted }),
    ...(fitted && { fitted }),
  }
}

export function exportModel(request, format = 'glb', { textures = true } = {}) {
  if (!Object.hasOwn(formats, format)) throw RangeError('format must be one of ' + Object.keys(formats).join(', '))
  if (!textures && format !== 'glb') throw RangeError('textures: false only works with glb')
  return build(request, async (model, info, { tree, lod }) => {
    let data
    if (format === 'glb' || format === 'gltf')
      data = await treegen.glb(model, format === 'glb', treegen.createTreeColliders(tree, lod.collision))
    else if (format === 'obj') data = treegen.objMesh(model)
    else data = await treegen.meshFile(model, format)
    data = Buffer.from(data)
    return { data: textures ? data : stripTextures(data), info }
  })
}

export function preview(request, { width = 700, angle = 0 } = {}) {
  return build(request, (model, info) => ({ png: sheet([render(model, width, { angle })], width), info }))
}

// Each variant is a partial request laid over `base`.
export async function compare(base, variants, { width = 1500, angle = 0, same_scale = false } = {}) {
  if (!Array.isArray(variants) || !variants.length || variants.length > 9)
    throw RangeError('variants must be a list of 1 to 9 requests')
  const size = Math.floor(width / Math.min(3, variants.length))
  const requests = variants.map(({ label, ...variant }) => {
    const request = { ...base, ...variant, changes: { ...base.changes, ...variant.changes } }
    if (variant.species && !variant.recipe) delete request.recipe
    if (variant.recipe && !variant.species) delete request.species
    return request
  })
  let metres
  if (same_scale) {
    metres = 0
    for (const request of requests)
      metres = Math.max(metres, await build(request, (model) => fit(extent(model, angle))))
  }
  const pictures = []
  const plants = []
  for (const [i, request] of requests.entries())
    await build(request, (model, info) => {
      pictures.push(render(model, size, { angle, metres }))
      plants.push({ number: i + 1, ...(variants[i].label && { label: variants[i].label }), ...info })
    })
  return { png: sheet(pictures, size), plants }
}
