export interface ParagraphBox {
  index: number
  top: number
  bottom: number
}

export interface AttentionEstimate {
  paragraphIndex: number
  progress: number
  confidence: number
}

export function estimateReadingAttention(input: {
  paragraphs: ParagraphBox[]
  viewportHeight: number
  attentionBand?: number
  scrollVelocity?: number
}): AttentionEstimate {
  const viewport = Math.max(1, input.viewportHeight)
  const band = Math.min(0.75, Math.max(0.2, input.attentionBand ?? 0.42))
  const target = viewport * band
  const ordered = input.paragraphs
    .filter(box => Number.isInteger(box.index) && Number.isFinite(box.top) && Number.isFinite(box.bottom))
    .sort((a, b) => a.index - b.index)
  if (ordered.length === 0) return { paragraphIndex: 0, progress: 0, confidence: 0 }

  let winner = ordered[0]
  let winnerDistance = Number.POSITIVE_INFINITY
  for (const box of ordered) {
    const distance = target < box.top ? box.top - target
      : target > box.bottom ? target - box.bottom
        : 0
    if (distance < winnerDistance) {
      winner = box
      winnerDistance = distance
    }
  }

  const count = Math.max(1, ordered[ordered.length - 1].index + 1)
  return estimate(winner.index, count, winnerDistance, viewport, input.scrollVelocity)
}

// Consecutive paragraphs in a single column have monotone top and bottom edges.
// The first one ending at or below the band and its predecessor bracket the target.
// Read only these candidates and the search path, even after a large scroll jump.
export function estimateOrderedReadingAttention(input: {
  count: number
  read: (index: number) => Pick<ParagraphBox, "top" | "bottom">
  viewportHeight: number
  attentionBand?: number
  scrollVelocity?: number
}): AttentionEstimate {
  const { count, read } = input
  if (!count) return { paragraphIndex: 0, progress: 0, confidence: 0 }
  const viewport = Math.max(1, input.viewportHeight)
  const target = viewport * Math.min(0.75, Math.max(0.2, input.attentionBand ?? 0.42))
  let lo = 0, hi = count
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (read(mid).bottom < target) lo = mid + 1
    else hi = mid
  }
  const after = lo < count ? Math.max(0, read(lo).top - target) : Infinity
  const before = lo > 0 ? target - read(lo - 1).bottom : Infinity
  return estimate(before <= after ? lo - 1 : lo, count, Math.min(before, after), viewport, input.scrollVelocity)
}

function estimate(index: number, count: number, winnerDistance: number, viewport: number, speed = 0): AttentionEstimate {
  const spatial = Math.max(0, 1 - winnerDistance / (viewport * 0.3))
  const velocity = Math.abs(Number.isFinite(speed) ? speed : 0)
  const stability = Math.max(0.25, 1 - velocity / 1_400)
  return {
    paragraphIndex: index,
    progress: count <= 1 ? 0 : index / (count - 1),
    confidence: Math.min(1, spatial * stability),
  }
}
