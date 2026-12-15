// Extra picks are rejected before scoring, so each wrong pick displaces a right one.
export function pointsFor(correct: number[], selected: number[]) {
  return 4 * correct.filter(i => selected.includes(i)).length / correct.length
}

export const weightAt = (index: number) => 1.1 ** index

export function finalScore(points: number[], weights: number[]) {
  const total = points.reduce((sum, p, i) => sum + p * weights[i]!, 0)
  return Number((total / weights.reduce((a, b) => a + b, 0)).toFixed(4))
}
