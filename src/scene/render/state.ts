/** What the renderer tells the rest of the view, and what it can be asked. */
export const renderer = {
  /** Something that casts shadows has moved (`near`: small, close by) or the ground was refined. */
  shadowsChanged: (_near: boolean): void => {},
  /** Frames averaged into the still being taken (0: a moving picture). */
  still: 0,
  fps: 0,
  /** Shadow tiles drawn so far. */
  tiles: 0,
  /** Fraction of the width drawn now. */
  scale: 1,
}
