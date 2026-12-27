import { DX_CANCRI_QUICK, parallaxData } from '../../testing/parallax-fixtures'

export const example = () => {
  const d = parallaxData(DX_CANCRI_QUICK)
  return { image: [d.calibrated[0]], sources: [d.sources[0]] }
}
