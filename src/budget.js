// Finds settings that keep a plant under a number of triangles.

const lerp = (a, b, t) => a + (b - a) * t
const round = (value) => Math.round(value * 1000) / 1000

// Savings in the order that costs the least in looks. `amount` runs from 0 to
// 1 and only matters for the last one, which thins the branches out and makes
// the leaves larger so that the plant stays full.
function savings(recipe, limits, locked, step, amount = 0) {
  const changes = {}
  const set = (key, value) => {
    if (!locked.has(key) && limits[key] && recipe[key] !== value) changes[key] = value
  }
  if (step >= 1 && recipe.branchCards !== 'single') set('branchCards', 'single')
  if (step >= 2) for (const key of ['ringRes', 'curveRes']) set(key, Math.min(recipe[key], 0.25))
  if (step >= 3) {
    for (const [key, least] of [['branches', 0.3], ['forks', 0.25]])
      if (limits[key]) set(key, Math.max(limits[key].minimum, Math.round(lerp(recipe[key], recipe[key] * least, amount))))
    if (limits.leafSize)
      set('leafSize', round(Math.min(limits.leafSize.maximum, recipe.leafSize * lerp(1, 2.6, amount))))
    if (amount > 0.6 && limits.density) set('density', round(recipe.density * lerp(1, 0.6, (amount - 0.6) / 0.4)))
  }
  return changes
}

// `count` builds a plant with some changes and returns its triangles.
export async function fitBudget({ recipe, limits, locked, max, count }) {
  let least = await count({})
  if (least <= max) return {}
  const attempt = async (step, amount) => {
    const changes = savings(recipe, limits, locked, step, amount)
    const triangles = await count(changes)
    least = Math.min(least, triangles)
    return triangles <= max && changes
  }
  for (const step of [1, 2]) {
    const changes = await attempt(step)
    if (changes) return changes
  }
  let best = await attempt(3, 1)
  if (!best)
    throw new RangeError(
      `Cannot get under ${max} triangles, the least is ${least}.` +
        (locked.size ? ` Settings in changes are kept as given: ${[...locked].join(', ')}` : ''),
    )
  // Halve the range to keep as much of the plant as the budget allows.
  for (let low = 0, high = 1, i = 0; i < 5; i++) {
    const middle = (low + high) / 2
    const changes = await attempt(3, middle)
    if (changes) [best, high] = [changes, middle]
    else low = middle
  }
  return best
}
