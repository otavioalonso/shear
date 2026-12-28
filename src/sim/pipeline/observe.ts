import type { Body } from '../body'
import { withOptics } from '../optics/condition'
import type { Instrument } from '../optics/instrument'
import { synthesize } from '../optics/synthesize'
import { makeProduct, type DataProduct } from '../products'
import type { SkyModel } from '../sky/model'
import type { Job, Universe } from '../world'
import type { Image } from './image'

/**
 * The raw image of a finished observation job, as a data product. Its id
 * depends only on the job (and so on the universe, telescope and request),
 * so every client that computes it gets the same product. A telescope's
 * dust and focus at the time (job.optics) change the instrument it images
 * with, and the focuser reading goes in the header.
 */
export function observationProduct(
  universe: Universe, body: Body, job: Job, instrument: Instrument, sky: SkyModel,
): DataProduct<Image> {
  const inst = job.optics ? withOptics(instrument, job.optics) : instrument
  const { image } = synthesize({ universe, body, structureId: job.structureId, job, instrument: inst, sky })
  if (job.optics) image.header.focuser = job.optics.focuser
  return makeProduct('image', image, {
    stage: {
      name: 'observe',
      version: '1',
      params: {
        ...job.request, job: job.id, structure: job.structureId, instrument: instrument.id, startTick: job.startTick,
        ...(job.optics ? { optics: { dust: job.optics.dust, defocus: job.optics.defocus, focuser: job.optics.focuser } } : {}),
      },
    },
    inputs: [],
    createdBy: job.owner,
    createdTick: job.endTick,
  })
}
