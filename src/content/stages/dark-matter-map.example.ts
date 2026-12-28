import { lensingData } from '../../testing/fixtures'

export const example = () => {
  const d = lensingData()
  return { shapes: [d.shapes], test: [d.test], redshifts: [d.redshifts], picture: [d.picture] }
}
