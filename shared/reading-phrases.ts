import {
  musicBrainTimelineSchema, stableMusicBrainHash,
  type MusicBrainCompilationV1, type MusicBrainNoteEventV1, type MusicBrainScoreV1,
} from "./music-brain"

/** Original reading accompaniment. Relative scale steps, octave 0 at the bass
 * tonic. The book keeps a contour. Answers, inner rhythm and timing follow the
 * edition/chapter seed. Only applied to an explicitly undirected local cue. */
export const READING_PHRASE_RULES = "tloque-reading-phrases-v2" as const
const major = [0, 2, 4, 5, 7, 9, 11]
const minor = [0, 2, 3, 5, 7, 8, 10]
type Cell = readonly [beat: number, step: number, length: number, effort: number]
const calls: readonly Cell[][] = [
  [[0.5, 18, 1.32, .23], [2, 16, .75, .20], [2.97, 15, .83, .17]],
  [[0.96, 14, .85, .18], [2, 16, .53, .22], [2.65, 18, 1.19, .20]],
  [[0.5, 16, 1.74, .22], [2.52, 18, .4, .17], [3.04, 15, .79, .19]],
  [[0.95, 11, .46, .16], [1.5, 14, .81, .21], [2.52, 16, 1.27, .2]],
]

export function arrangeReadingPhrase(input: MusicBrainScoreV1, compilation: MusicBrainCompilationV1): MusicBrainCompilationV1 {
  const region = compilation.plan.regions[0]
  if (compilation.plan.regions.length !== 1 || region.silence || region.meter[0] !== 4
    || region.musicEndBeat - region.musicStartBeat !== 32) return compilation

  const scale = region.mode === "minor" ? minor : major
  const key = stableMusicBrainHash(input.leitmotifs[0]?.signature ?? String(input.bookId))
  const color = (input.seed >>> 4) % 3
  const reply = (key >>> 6) % 2
  const turn = (key >>> 9) % 2
  const degree = (step: number) => input.rootMidi + Math.floor(step / 7) * 12 + scale[(step % 7 + 7) % 7]
  const roots = scale === minor
    ? [0, -2, 2, -1, -4, turn ? 0 : -2, -3, 0]
    : [0, -2, -4, -3, 1, turn ? -2 : -4, -3, 0]
  // The lower strings answer across the middle of the phrase. End the line
  // early so the final cadence can settle by itself.
  const answer = scale === minor ? [0, 0, 9, 10, 12, 9, 8, 0] : [0, 0, 10, 8, 10, 12, 11, 0]
  const melody: readonly Cell[][] = [
    calls[key % calls.length],
    reply
      ? [[0, 14, 1.92, .20], [2.44, 12, .67, .16], [3.32, 14, .54, .14]]
      : [[0, 14, 2.38, .21], [3.01, color === 1 ? 12 : 16, .77, .14]],
    scale === minor
      ? [[0.04, 13, 1.20, .20], [1.53, 11, .6, .155], [2.48, 13, 1.24, .18]]
      : [[0.03, 12, 1.43, .19], [2, 14, 1.49, .18]],
    scale === minor
      ? [[0.05, 17, 1.6, .225], [2, 16, .43, .15], [2.51, 15, 1.13, .175]]
      : [[0.05, 18, 1.57, .22], [1.99, 17, .43, .165], [2.52, 15, .88, .17]],
    reply
      ? [[.49, 17, .94, .19], [1.49, 19, 1.28, .225], [3.02, 17, .73, .175]]
      : [[0.47, 19, 1.25, .222], [1.98, 18, .4, .175], [2.47, 17, .75, .19], [3.47, 15, .41, .16]],
    scale === minor
      ? [[0, 14, 1.44, .21], [1.53, 16, .78, .17], [2.53, 18, 1.15, .185]]
      : [[0, 14, 1.87, .21], [2.47, turn ? 16 : 17, 1.2, .18]],
    color === 2
      ? [[0.06, 17, 1.7, .20], [2.01, 15, 1.22, .17]]
      : [[0.07, 17, .96, .205], [1.52, 15, .79, .185], [2.55, 11, .89, .145]],
    [[0.11, 14, 2.83, .175]],
  ]
  const notes: MusicBrainNoteEventV1[] = []
  for (let bar = 0; bar < 8; bar++) {
    const root = roots[bar]
    const lift = bar === 4 ? 1.05 : bar === 7 ? .87 : bar === 3 ? .91 : 1
    const at = region.musicStartBeat + bar * 4
    const add = (voice: MusicBrainNoteEventV1["voice"], [beat, step, length, effort]: Cell) => {
      const id = `${region.regionId}:${voice}:${bar}:${notes.length}`
      const unit = (stableMusicBrainHash(`${input.seed}:${id}`) % 1024) / 1024
      const offset = beat === 0 ? 0 : (unit - .5) * .026
      notes.push({ id, regionId: region.regionId, kind: "note", voice,
        beat: at + beat + offset, durationBeats: length,
        midi: degree(step), velocity: effort * lift * (.96 + .08 * unit),
        characterId: voice === "leitmotif" ? input.leitmotifs[0]?.characterId ?? null : null,
      })
    }
    const figure = (cell: Cell) => {
      // Do not restrike the held inner voice on the same key.
      const [beat, step, length, effort] = cell
      if (!answer[bar] || step !== answer[bar]) add("motion", cell)
      else if (bar === 2 && beat < 1.5) add("motion", [beat, step, Math.min(length, 1.43 - beat), effort])
    }
    add("foundation", [0, root, bar === 7 ? 3.12 : bar === 3 ? 2.98 : 3.58, bar === 4 ? .136 : .119])
    if (answer[bar]) {
      const enter = bar === 2 ? 1.51 : bar === 4 ? .35 : .08
      add("foundation", [enter, answer[bar], (bar === 6 ? 2.42 : 3.92) - enter, bar === 4 ? .134 : .106])
    }
    // Rotate the accompaniment, including a half-bar rest before the return.
    const shape = (bar + color) % 3
    if (bar === 7) {
      figure([.46, 4, 2.14, .11])
      figure([1.07, 9, 1.66, .123])
    } else if (bar === 3) {
      figure([.56, root + 4, 1.2, .115])
      figure([1.47, root + 7, .68, .097])
    } else if (shape === 1) {
      figure([.54, root + 7, 1.84, .124])
      figure([1.51, root + 4, 1.09, .103])
      figure([2.8, root + 9, .89, .109])
    } else {
      figure([.47, root + 4, 1.59, .115])
      figure([1.06, root + (shape === 2 ? 7 : 9), 1.38, .13])
      figure([shape === 2 ? 2.45 : 2.04, root + (shape === 2 ? 9 : 7), .87, .113])
      if (shape === 0 && bar !== 6) figure([3.15, root + 9, .66, .094])
    }
    for (const cell of melody[bar]) add("leitmotif", cell)
  }
  const events = [...compilation.timeline.events.filter(event => event.kind !== "note"), ...notes]
    .sort((a, b) => a.beat - b.beat || Number(a.kind === "note") - Number(b.kind === "note"))
  return {
    plan: { ...compilation.plan, regions: [{ ...region,
      progressionDegrees: roots.map(step => (step + 7) % 7), harmonicRhythmBeats: 4,
    }] },
    timeline: musicBrainTimelineSchema.parse({ ...compilation.timeline, events }),
  }
}
