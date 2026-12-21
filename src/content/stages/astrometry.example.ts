import { GLIESE_250_QUICK, parallaxData } from '../../testing/parallax-fixtures'

export const example = () => {
  const d = parallaxData(GLIESE_250_QUICK)
  return { image: [d.calibrated[0]], sources: [d.sources[0]] }
}
