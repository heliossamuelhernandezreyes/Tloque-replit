import { accountStorage as localStorage } from "@/lib/account-context"
import { useEffect, useState } from "react"
import { estimateOrderedReadingAttention, type AttentionEstimate } from "@shared/attention"

const DEFAULT_ATTENTION: AttentionEstimate = { paragraphIndex: 0, progress: 0, confidence: 0 }

function savedBand(): number {
  try {
    const value = Number(localStorage.getItem("tloque_attention_band") ?? 0.42)
    return Number.isFinite(value) ? Math.min(0.75, Math.max(0.2, value)) : 0.42
  } catch {
    return 0.42
  }
}

export function useReadingAttention(chapterKey: string, enabled: boolean) {
  // A callback ref follows the new article even when AnimatePresence delays its mount.
  const [container, containerRef] = useState<HTMLDivElement | null>(null)
  const [reading, setReading] = useState({ key: "", estimate: DEFAULT_ATTENTION })

  useEffect(() => {
    if (!enabled || !container || container.dataset.chapterKey !== chapterKey) return
    const scroller = container.closest<HTMLElement>('[data-testid="reader-scroll"]')
    if (!scroller) return

    const band = savedBand()
    const paragraphs = container.children
    let raf = 0
    let settle = 0
    let lastY = scroller.scrollTop
    let lastAt = performance.now()
    const measure = (now: number) => {
      raf = 0
      const scrollY = scroller.scrollTop
      const velocity = (scrollY - lastY) * 1000 / Math.max(16, now - lastAt)
      lastY = scrollY
      lastAt = now
      const next = estimateOrderedReadingAttention({
        count: paragraphs.length,
        read: index => paragraphs[index].getBoundingClientRect(),
        viewportHeight: window.innerHeight,
        attentionBand: band,
        scrollVelocity: velocity,
      })
      setReading(current => (
        current.key === chapterKey && current.estimate.paragraphIndex === next.paragraphIndex
          && current.estimate.progress === next.progress && Math.abs(current.estimate.confidence - next.confidence) < 0.04
          ? current : { key: chapterKey, estimate: next }
      ))
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure) }
    const onScroll = () => {
      schedule()
      window.clearTimeout(settle)
      // A final sample restores confidence after a fling with no further scroll events.
      settle = window.setTimeout(schedule, 150)
    }
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null
    observer?.observe(container)
    schedule()
    settle = window.setTimeout(schedule, 320)
    scroller.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", schedule)
    return () => {
      window.clearTimeout(settle)
      cancelAnimationFrame(raf)
      observer?.disconnect()
      scroller.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", schedule)
    }
  }, [chapterKey, container, enabled])

  return { containerRef, attention: enabled && reading.key === chapterKey ? reading.estimate : DEFAULT_ATTENTION }
}
