import { calibrationData } from '../../testing/fixtures'

export const example = () => {
  const d = calibrationData()
  return { shapes: [d.shapes], test: [d.test], redshifts: [d.redshifts] }
}
