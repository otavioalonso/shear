import { GLIESE_250_QUICK, parallaxData } from '../../testing/parallax-fixtures'

export const example = () => ({ catalogs: parallaxData(GLIESE_250_QUICK).astrometry })
