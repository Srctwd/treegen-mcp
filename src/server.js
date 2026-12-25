import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { checkRecipe, readGlb, readRecipe, save, target } from './files.js'
import { compareTextures, inspectGlb } from './glb.js'
import { dress } from './recipe.js'

const extensions = {
  glb: '.glb', gltf: '.gltf', fbx: '.fbx', objFile: '.obj', obj: '.zip', usdz: '.usdz', ply: '.ply',
  stl: '.stl', engine: '.treegen', nanite: '.treegen', maps: '.zip', atlas: '.zip', bundle: '.zip',
  snap: '.png',
}
const instructions = `Design procedural trees, bushes and other plants with TreeGen Studio and export them as game assets.
One plant is open at a time. Usual order: search_plants, load_plant (or load_recipe), compare_variants to try
settings side by side, edit_plant with the winner, export_model, save_recipe.
- species decides how a plant grows. For a bush, start from a shrub, not from a shrunken tree.
- To match an existing tree, load the shape you want and call dress_as with that tree's recipe or species.
- Useful form settings: height (metres), radius, branches, forks, spread, start, density, leafSize. Lower
  branches, forks, ringRes and curveRes to save triangles, then raise density or leafSize to fill gaps.
- branchCards "single" draws whole leaf clusters as cards and saves the most triangles by far. "off" draws each leaf.
- widthCap and heightCap flatten leaves against a box. Avoid them unless a clipped hedge is wanted.
- Look at the pictures. Settings alone do not show whether a plant is sparse or boxy.`

const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 1) }] })
const picture = (data, value) => ({
  content: [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }, ...text(value).content],
})
const settings = z.record(z.string(), z.any())
const seed = z.number().int().min(0).max(999999)
const width = z.number().int().min(300).max(2400)

export function createServer(studio, version) {
  const server = new McpServer({ name: 'treegen', version }, { instructions })
  // There is one app with one open plant, so calls take turns.
  let queue = Promise.resolve()
  function tool(name, description, inputSchema, run, annotations = {}) {
    server.registerTool(
      name,
      { description, inputSchema, annotations: { openWorldHint: false, destructiveHint: false, ...annotations } },
      (args) => {
        const result = queue.then(() => run(args))
        queue = result.catch(() => {})
        return result
      },
    )
  }
  const readOnly = { readOnlyHint: true }

  async function summary(extra) {
    const { species, seed, height, branches, forks, density, leafSize, lod } = await studio.recipe()
    return {
      species, seed, height, branches, forks, density, leafSize,
      meshProfile: lod?.profile, ...(await studio.stats()), ...extra,
    }
  }
  async function find(name) {
    const { assets } = await studio.call('treegen_search', { search: name, limit: 30 })
    const match = assets.find((asset) => asset.name.toLowerCase() === name.toLowerCase())
    if (match) return match
    const close = assets.slice(0, 8).map((asset) => asset.name)
    throw Error(`No plant named "${name}".` + (close.length ? ' Close matches: ' + close.join(', ') : ''))
  }
  const changed = (adjusted) => (Object.keys(adjusted).length ? { adjusted } : {})
  // Runs `work`, then puts the open plant back even if it failed.
  async function borrowing(work) {
    const before = await studio.recipe()
    try {
      return await work(before)
    } finally {
      await studio.load(before)
    }
  }
  async function open(id, seed) {
    await studio.call('treegen_select', { id, ...(seed !== undefined && { seed }) })
  }

  tool(
    'search_plants',
    'Search the TreeGen library of over 2,000 plants by common name, botanical name, habitat or tag.',
    {
      search: z.string().max(120).optional(),
      kind: z.string().optional().describe('For example tree, shrub, bush, fern, grass, flower, rock'),
      limit: z.number().int().min(1).max(30).default(15),
      offset: z.number().int().min(0).default(0),
    },
    async (args) => text(await studio.call('treegen_search', args)),
    readOnly,
  )

  tool(
    'load_plant',
    'Open a library plant by exact name. Replaces the open plant.',
    {
      name: z.string().describe('Exact name from search_plants, such as "English Oak"'),
      seed: seed.optional(),
      mesh_profile: z.enum(['full', 'game', 'mobile']).default('game').describe('Mesh detail; game draws leaf clusters as cards'),
    },
    async ({ name, seed, mesh_profile }) => {
      await open((await find(name)).id, seed)
      await studio.call('treegen_lod', { profile: mesh_profile })
      return text(await summary())
    },
  )

  tool(
    'load_recipe',
    'Open a TreeGen recipe from a .json file or given inline. Replaces the open plant. Reports settings TreeGen adjusted.',
    { path: z.string().optional(), recipe: settings.optional() },
    async ({ path, recipe }) => {
      if (!path === !recipe) throw Error('Give either path or recipe')
      const adjusted = await studio.load(recipe ? checkRecipe(recipe) : await readRecipe(path))
      return text(await summary(changed(adjusted)))
    },
  )

  tool('get_recipe', 'Get every setting of the open plant.', {}, async () => text(await studio.recipe()), readOnly)

  tool(
    'list_controls',
    'List the settings edit_plant accepts for the open plant, with their limits, choices and variants.',
    { filter: z.string().optional().describe('Only settings whose name contains this') },
    async ({ filter = '' }) => {
      const controls = Object.entries(await studio.call('treegen_controls'))
      return text(Object.fromEntries(controls.filter(([key]) => key.toLowerCase().includes(filter.toLowerCase()))))
    },
    readOnly,
  )

  tool(
    'edit_plant',
    'Change settings of the open plant. Fails on a value outside its limits. A new species keeps the other settings.',
    { changes: settings.describe('For example {"height": 2, "branches": 11, "leafSize": 0.6}') },
    async ({ changes }) => {
      if (changes.species === undefined) {
        await studio.call('treegen_edit', changes)
        return text(await summary())
      }
      const { name } = await find(String(changes.species))
      const adjusted = await studio.load({ ...(await studio.recipe()), ...changes, species: name })
      return text(await summary(changed(adjusted)))
    },
  )

  tool(
    'dress_as',
    'Give the open plant the leaves, bark and colours of another one, keeping its own shape. Use it to make a bush that matches a tree.',
    {
      species: z.string().optional().describe('Library plant to copy the look of'),
      recipe_path: z.string().optional().describe('Or a recipe .json to copy the look of'),
      keep_flowers: z.boolean().default(false),
    },
    async ({ species, recipe_path, keep_flowers }) => {
      if (!species === !recipe_path) throw Error('Give either species or recipe_path')
      const form = await studio.recipe()
      let look
      if (recipe_path) look = await readRecipe(recipe_path)
      else {
        const { id } = await find(species)
        look = await borrowing(async () => {
          await open(id)
          return studio.recipe()
        })
      }
      const adjusted = await studio.load(dress(form, look, { keepFlowers: keep_flowers }))
      return text(await summary(changed(adjusted)))
    },
  )

  tool(
    'preview',
    'Take a picture of the open plant.',
    { width: width.default(900) },
    async ({ width }) => {
      await studio.shoot('', true)
      return picture(await studio.sheet(width), await summary())
    },
    readOnly,
  )

  tool(
    'compare_variants',
    'Try several sets of changes on the open plant and see them side by side in one picture with triangle counts. The open plant is left as it was. Each plant is framed to fit, so compare sizes by the numbers.',
    {
      variants: z
        .array(z.object({ label: z.string().max(40), changes: settings }))
        .min(1)
        .max(9)
        .describe('Changes are recipe settings and may include species and seed'),
      width: width.default(1500),
    },
    async ({ variants, width }) =>
      borrowing(async (base) => {
        const results = []
        for (const [i, { label, changes }] of variants.entries()) {
          const adjusted = await studio.load({ ...base, ...changes })
          const stats = await studio.stats()
          await studio.shoot(`${label} · ${stats.triangles?.toLocaleString('en-US')} tris`, i === 0)
          results.push({ label, ...stats, ...changed(adjusted) })
        }
        return picture(await studio.sheet(width), results)
      }),
    readOnly,
  )

  tool(
    'export_model',
    'Export the open plant to a file. GLB suits most engines. For glb, also reports triangles, size in metres and texture hashes.',
    {
      path: z.string().describe('Output file. Relative paths start at TREEGEN_OUTPUT_DIR or the working folder'),
      format: z
        .enum(Object.keys(extensions))
        .default('glb')
        .describe('objFile is one OBJ, obj a ZIP with materials, engine a pack for the TreeGen engine plugins, maps the textures, atlas an impostor, bundle all LODs, snap a transparent PNG'),
      overwrite: z.boolean().default(false),
    },
    async ({ path, format, overwrite }) => {
      const output = await target(path, extensions[format], overwrite)
      const data = await studio.export(format)
      const file = await save(output, data)
      return text({ file, ...(format === 'glb' ? inspectGlb(data) : { bytes: data.length }) })
    },
    { destructiveHint: true },
  )

  tool(
    'save_recipe',
    'Save the open plant as a .json recipe that TreeGen Studio and load_recipe can open.',
    { path: z.string(), overwrite: z.boolean().default(false) },
    async ({ path, overwrite }) => {
      const output = await target(path, '.json', overwrite)
      const recipe = await studio.recipe()
      return text({ file: await save(output, JSON.stringify(recipe, null, 2) + '\n'), species: recipe.species })
    },
    { destructiveHint: true },
  )

  tool(
    'inspect_glb',
    'Report triangles, size and textures of a GLB. With compare_to, tells which base colour textures are byte-identical, so that two models can share a material.',
    { path: z.string(), compare_to: z.string().optional() },
    async ({ path, compare_to }) => {
      const info = inspectGlb(await readGlb(path))
      if (compare_to) info.texturesComparedTo = compareTextures(info, inspectGlb(await readGlb(compare_to)))
      return text(info)
    },
    readOnly,
  )

  tool(
    'studio_call',
    "Call one of TreeGen Studio's own tools for anything the other tools do not cover, such as growth, wind, shaders, impostors, forests and undo. Without a name, lists them with their inputs.",
    { name: z.string().optional(), args: settings.default({}) },
    async ({ name, args }) => {
      if (!name) return text((await studio.tools()).filter((t) => t.name !== 'treegen_export'))
      if (name === 'treegen_export') throw Error('Use export_model')
      return text(await studio.call(name, args))
    },
  )
  return server
}
