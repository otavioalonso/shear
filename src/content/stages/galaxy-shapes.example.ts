import { lensingData } from '../../testing/fixtures'

export const example = () => {
  const d = lensingData()
  return { exposures: d.deep, stars: [d.stars] }
}
