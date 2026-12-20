import { firstLightData } from '../../testing/fixtures'

export const example = () => {
  const d = firstLightData()
  return { science: [d.science], bias: [d.masterBias], flat: [d.masterFlat] }
}
