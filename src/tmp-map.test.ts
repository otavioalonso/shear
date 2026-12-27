import { it } from 'vitest'
import { appendFileSync, writeFileSync } from 'node:fs'
import { Vector3 } from 'three'
import { createTerrain } from '/home/user/shear/src/sim/terrain'
import { HOME, HOME_PARAMS, newHomeWorld } from '/home/user/shear/src/sim/home'
it('map', () => {
  const w = newHomeWorld('p'), site = new Vector3(...w.structures.derelict.site).normalize()
  const R = HOME.radius
  const up = site.clone(), e = new Vector3(0, 1, 0).cross(up).normalize(), n = up.clone().cross(e)
  const relief = (seed: string) => ({ massifs: { seed, amplitude: 2000, wavelength: 13000, octaves: 11, gain: 0.48, region: 60000, coverage: +(process.env.COV ?? 0.42) }, craters: { density: 0.02, minDiameter: 4, maxDiameter: 1500 }, hummocks: { amplitude: 0.5, wavelength: 24, octaves: 6, gain: 0.5 } })
  const out: unknown[] = []
  const grid = (t: ReturnType<typeof createTerrain>, half: number, N: number) => Array.from({ length: N * N }, (_, k) => {
    const x = ((k % N) / (N - 1) * 2 - 1) * half / R, y = (1 - Math.floor(k / N) / (N - 1) * 2) * half / R
    const d = up.clone().addScaledVector(e, x).addScaledVector(n, y).normalize()
    return +(t.radiusAt(d.x, d.y, d.z, half / N) - R).toFixed(2)
  })
  // Which seed puts a range 8-20 km from the site, and none at it?
  const score: [string, number, number][] = []
  for (let s = 0; s < 60; s++) {
    const t = createTerrain(R, { ...HOME_PARAMS.terrain, relief: relief(`m${s}`) })
    if (t.massifAt(up.x, up.y, up.z) > 0) continue
    let first = 99
    let around = 0
    for (let a = 0; a < 24; a++) for (let r = 3; r <= 30; r += 1.5) {
      const d = up.clone().addScaledVector(e, r * 1000 / R * Math.cos(a / 24 * 6.283)).addScaledVector(n, r * 1000 / R * Math.sin(a / 24 * 6.283)).normalize()
      if (t.massifAt(d.x, d.y, d.z) > 0.6) { first = Math.min(first, r); around++; break }
    }
    score.push([`m${s}`, first, around])
  }
  const pick = process.env.SEED ?? score.filter(x => x[1] >= 7 && x[1] <= 13).sort((a, b) => Math.abs(a[2] - 11) - Math.abs(b[2] - 11))[0]?.[0] ?? 'm0'
  appendFileSync(process.env.OUT + '.txt', [JSON.stringify(score), 'pick', pick, '\n'].join(' '))
  const t = createTerrain(R, { ...HOME_PARAMS.terrain, relief: relief(pick) })
  for (const [half, N] of [[40000, 300], [2500, 300], [150, 300]]) out.push({ half, N, h: grid(t, half, N) })
  const d = up.clone(), t0 = performance.now(); let q = 0
  for (let i = 0; i < 2e5; i++) q += t.radiusAt(d.x + i * 1e-7, d.y, d.z)
  const t1 = performance.now(); for (let i = 0; i < 2e5; i++) q += HOME.terrain.radiusAt(d.x + i * 1e-7, d.y, d.z)
  require('node:fs').appendFileSync(process.env.OUT + '.txt', ['µs per sample: new', (t1 - t0) / 200, 'old', (performance.now() - t1) / 200, q > 0, 'h at site', HOME.terrain.radiusAt(d.x, d.y, d.z) - R, t.radiusAt(d.x, d.y, d.z) - R, '\n'].join(' '))
  writeFileSync(process.env.OUT!, JSON.stringify(out))
}, 200000)
