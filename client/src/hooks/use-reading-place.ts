import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { accountStorage as store } from "@/lib/account-context"
import {
  chapterPercent, editionKey, loadMarks, loadPlace, locateParagraph, MAX_MARKS, samePlace,
  saveMarks, savePlace, startOf, unit, type ReadingEdition, type ReadingPlace,
} from "@shared/reading-place"

type Controls = { measure: () => ReadingPlace; restore: (point: ReadingPlace) => void; flush: () => void }
type Notice = "added" | "removed" | "limit" | "unavailable" | "resumed" | ""

// Used by both the signed-in reader and the offline downloads view.
// No requests, account switching or text storage are performed here.
export function useReadingPlace(
  book: ReadingEdition | null, chapter: number, count: number,
  turn: (next: number) => void, minutes: number, showHeader?: (visible: boolean) => void,
) {
  const key = book && count ? editionKey(book) : ""
  const scrollRef = useRef<HTMLDivElement>(null)
  const progressRef = useRef<HTMLDivElement>(null)
  const percentRef = useRef<HTMLSpanElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const controls = useRef<Controls | null>(null)
  const pending = useRef<ReadingPlace | null>(null)
  const [marks, setMarks] = useState<ReadingPlace[]>([])
  const [point, setPoint] = useState(() => startOf(chapter))
  const [notice, setNotice] = useState<Notice>("")
  const [indexOpen, setIndexOpen] = useState(false)
  const markHere = marks.findIndex(mark => samePlace(mark, point))

  useLayoutEffect(() => {
    setMarks(key ? loadMarks(store, key, count) : [])
    setNotice("")
    return () => { pending.current = null }
  }, [key, count])

  useLayoutEffect(() => {
    const root = scrollRef.current
    const text = root?.querySelector<HTMLElement>("[data-reader-text]")
    if (!root || !text || !key) return
    const children = text.children
    const box = (i: number) => children[i].getBoundingClientRect()
    const line = () => root.getBoundingClientRect().top + Math.min(108, root.clientHeight * 0.28)
    let frame = 0, timer = 0
    let previous = 0, dirty = false, closed = false, warned = false
    let anchor = startOf(chapter)
    const saved = pending.current ?? loadPlace(store, key, count)
    const requested = pending.current !== null
    pending.current = null
    const start = saved?.chapter === chapter && saved.paragraph < children.length ? saved : startOf(chapter)

    // Comments, support prompts and recommendations are not part of the chapter.
    const progress = () => {
      const y = root.scrollTop
      const bottom = text.getBoundingClientRect().bottom - root.getBoundingClientRect().top + y
      return y <= 0 ? 0 : unit(y / Math.max(1, bottom - root.clientHeight + 60))
    }
    const measure = (): ReadingPlace => {
      if (root.scrollTop <= 1 || text.getBoundingClientRect().top >= line()) return startOf(chapter)
      return { chapter, ...locateParagraph(children.length, box, line()), progress: progress() }
    }
    const paint = () => {
      frame = 0
      const ratio = progress()
      if (progressRef.current) progressRef.current.style.width = `${ratio * 100}%`
      if (percentRef.current) percentRef.current.textContent = `${chapterPercent(ratio)}%`
      if (timeRef.current) timeRef.current.textContent = `${Math.ceil(minutes * (1 - ratio))} min`
    }
    const record = () => {
      if (!savePlace(store, key, anchor) && !warned) {
        warned = true
        if (!closed) setNotice("unavailable")
      }
    }
    const flush = () => {
      window.clearTimeout(timer)
      if (!dirty) return
      dirty = false
      anchor = measure()
      if (!closed) setPoint(anchor)
      record()
    }
    const place = (target: ReadingPlace) => {
      if ((!target.progress && !target.paragraph && !target.fraction) || !children.length) {
        root.scrollTop = 0
      } else {
        const rect = box(Math.min(children.length - 1, target.paragraph))
        const position = rect.top + target.fraction * (rect.bottom - rect.top)
        root.scrollTop = Math.max(0, root.scrollTop + position - line())
      }
      previous = root.scrollTop
      paint()
    }
    const restore = (target: ReadingPlace) => {
      window.clearTimeout(timer)
      dirty = false
      anchor = target
      place(anchor)
      showHeader?.(true)
      setPoint(anchor)
      record()
    }
    const onScroll = () => {
      const y = Math.max(0, root.scrollTop)
      // Programmatic seeks are already painted and persisted. A synthetic
      // scroll must not obscure the active paragraph during a font reflow.
      if (!dirty && Math.abs(y - previous) < 0.5) return
      const delta = y - previous
      if (y < 40 || delta < -8) showHeader?.(true)
      else if (delta > 8 && y > 80) showHeader?.(false)
      if (Math.abs(delta) > 8 || y === 0) previous = y
      if (!frame) frame = requestAnimationFrame(paint)
      dirty = true
      window.clearTimeout(timer)
      timer = window.setTimeout(flush, 180)
    }
    const onHidden = () => { if (document.hidden) flush() }
    controls.current = { measure, restore, flush }
    restore(start)
    if (!requested && start.progress > 0 && !warned) {
      setNotice("resumed")
    }
    // Follow layout changes, including late fonts and device rotation. Ignore
    // the initial observer notification if the reader already scrolled.
    let width = text.clientWidth, height = text.clientHeight, viewport = root.clientHeight
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      if (closed) return
      if (width !== text.clientWidth || height !== text.clientHeight || viewport !== root.clientHeight) {
        width = text.clientWidth
        height = text.clientHeight
        viewport = root.clientHeight
        if (!dirty && anchor.progress > 0) place(anchor)
        else paint()
      }
    }) : null
    resize?.observe(text)
    resize?.observe(root)
    root.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      closed = true
      if (text.isConnected && root.isConnected) flush()
      if (frame) cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      resize?.disconnect()
      root.removeEventListener("scroll", onScroll)
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", onHidden)
      controls.current = null
    }
  }, [key, chapter, count, showHeader, minutes])

  const flush = useCallback(() => controls.current?.flush(), [])
  function goTo(next: number, target = startOf(next)) {
    if (next < 0 || next >= count || next !== target.chapter) return
    flush()
    setNotice("")
    setIndexOpen(false)
    if (next === chapter) controls.current?.restore(target)
    else {
      pending.current = target
      turn(next)
    }
  }
  function update(next: ReadingPlace[], message: Notice) {
    if (!key || !saveMarks(store, key, next)) { setNotice("unavailable"); return }
    setMarks(next)
    setNotice(message)
  }
  function remove(mark: ReadingPlace) {
    const current = loadMarks(store, key, count)
    update(current.filter(item => !samePlace(item, mark)), "removed")
  }
  function toggle() {
    const here = controls.current?.measure()
    if (!key || !here) return
    flush()
    setPoint(here)
    const current = loadMarks(store, key, count)
    if (current.some(item => samePlace(item, here))) { remove(here); return }
    if (current.length >= MAX_MARKS) { setNotice("limit"); return }
    update([here, ...current], "added")
  }
  function openIndex() {
    flush()
    setMarks(loadMarks(store, key, count))
    setIndexOpen(true)
    setNotice("")
  }
  return { scrollRef, progressRef, percentRef, timeRef, marks, markHere, indexOpen, notice, setNotice, setIndexOpen, openIndex, goTo, toggle, remove, flush }
}

export type ReadingControls = ReturnType<typeof useReadingPlace>
