import { useRef, useSyncExternalStore, type JSX } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, Noise, SMAA, ToneMapping, Vignette } from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode, type BloomEffect } from 'postprocessing'
import { HalfFloatType } from 'three'
import { settings, settingsVersion, subscribeSettings } from './settings'
import { STYLE } from './style'

/**
 * The camera's image: the scene rendered in linear light (half floats, so
 * lamps and the Sun keep their real ratios), then:
 *
 * - bloom: light scattered in the lens and eye around very bright things
 *   (real: glare; its strength is a style factor, STYLE.bloom);
 * - tone mapping (AgX, a filmic curve), with the eye's adaptation as the
 *   exposure (Sun.tsx sets it);
 * - edge smoothing (SMAA), a faint vignette and film grain (style).
 *
 * Bloom picks out what is bright after exposure: its threshold follows the
 * exposure, so a lamp glows the same whether your eyes are adapted to
 * daylight or to the dark.
 */
export default function Post() {
  useSyncExternalStore(subscribeSettings, settingsVersion)
  const { gl } = useThree()
  const bloom = useRef<BloomEffect>(null)
  useFrame(() => {
    const b = bloom.current
    if (b) b.luminanceMaterial.threshold = STYLE.bloomThreshold / Math.max(gl.toneMappingExposure, 1e-3)
  })
  const { bloom: glow, antialiasing, filmic } = settings
  const effects = [
    glow && <Bloom key="bloom" ref={bloom} intensity={STYLE.bloom} luminanceSmoothing={0.4} mipmapBlur radius={0.75} />,
    <ToneMapping key="tone" mode={ToneMappingMode.AGX} />,
    // The grade: AgX keeps bright colours from shifting hue but greys them; this gives the colour back.
    <HueSaturation key="sat" saturation={STYLE.gradeSaturation} />,
    <BrightnessContrast key="contrast" contrast={STYLE.gradeContrast} />,
    antialiasing && <SMAA key="smaa" />,
    filmic && <Vignette key="vignette" offset={0.32} darkness={0.42} />,
    filmic && <Noise key="grain" opacity={0.03} blendFunction={BlendFunction.OVERLAY} />,
  ].filter((e): e is JSX.Element => !!e)
  // Rebuild the chain when the settings change (the key).
  return (
    <EffectComposer key={`${glow}${antialiasing}${filmic}`} multisampling={0} frameBufferType={HalfFloatType}>
      {effects}
    </EffectComposer>
  )
}
