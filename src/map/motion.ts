import type Map from 'ol/Map';

/** Animation length, or none when the user asks the system for reduced motion (WCAG 2.3.3). */
export const duration = (ms: number): number =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;

/** Runs `then` once the map stands still: after a keyboard pan it still moves, and Enter means the centre where it stops. */
export function whenStill(map: Map, then: () => void): void {
  if (map.getView().getAnimating()) map.once('moveend', then);
  else then();
}
