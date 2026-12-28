# Stages not yet in the game

The supernova stages: finding new lights, their light curves, and the fit.
They are tested (`../supernovae.test.ts`, `../supernova-curve.test.ts`) but not
registered, for the game cannot run them yet. Still missing:

- the pipeline worker must hand a stage with `rereads` the means to make a
  frame's pixels again (`StageContext.reread`);
- windowed exposures (`ObservationRequest.window`) must be commanded, and
  routed to `reduceWindow`;
- a `<id>.example.ts` for each.

Then move them to `../stages/`, where they register themselves.
