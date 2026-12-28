import { mosaicExposure } from '../../testing/fixtures'

export const example = () => ({ exposures: ['g', 'r', 'i'].map(f => mosaicExposure(f)) })
