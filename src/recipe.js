// Recipe helpers. A recipe is TreeGen's flat JSON of settings for one plant.

// Fields that decide a plant's form. Everything else is its look: leaves,
// leaf cards, bark and colours.
const formFields = new Set(
  `kind version lod species seed variant habit detail curveRes ringRes height heightMode radius bend
   lean irregularity trunkNoise trunkNoiseScale trunkSmooth flare surfaceRoots rootSite branches start
   spread lift twist forks tipRadius density leafSize droop cutHeight cutAngle cutBranches regrowthYears
   leafLow leafHigh heightCap widthCap depthCap vigour growth deadStubs epiphytes paint pencil`.split(/\s+/),
)

export const lookOf = (recipe) =>
  Object.fromEntries(Object.entries(recipe).filter(([key]) => !formFields.has(key)))

// `form` keeps its shape and species but takes on the look of `look`.
export function dress(form, look, { keepFlowers = false } = {}) {
  const result = { ...form, ...lookOf(look), leafSource: look.species, barkSource: look.species }
  if (keepFlowers) result.organ = form.organ
  else result.organ = 'none'
  return result
}

const same = (a, b) =>
  typeof a === 'string' && typeof b === 'string'
    ? a.toLowerCase() === b.toLowerCase()
    : JSON.stringify(a) === JSON.stringify(b)

// Requested settings that TreeGen clamped, replaced or dropped.
export function adjustments(requested, actual) {
  const out = {}
  for (const [key, value] of Object.entries(requested))
    if (key !== 'lod' && !same(value, actual[key])) out[key] = { requested: value, actual: actual[key] ?? null }
  return out
}
