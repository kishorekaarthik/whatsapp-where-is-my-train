/**
 * Returns the delay step (e.g. 30, 60, 90) to alert at, or null when the delay
 * hasn't crossed a step above the last one alerted.
 */
export function nextAlertThreshold(delayMin: number, lastAlerted: number, step: number): number | null {
  const reached = Math.floor(delayMin / step) * step;
  return reached >= step && reached > lastAlerted ? reached : null;
}
