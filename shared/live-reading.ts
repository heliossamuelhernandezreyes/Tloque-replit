import {
  defaultMusicBrainSeed, leitmotifForCharacter, musicBrainScoreForProceduralRecipe,
  stableMusicBrainHash, type MusicBrainScoreV1,
} from "./music-brain"
import { createLiveRegionRenderer, type ReadingPalette } from "./music-brain-renderer"

export interface LiveReading {
  bookId: string
  chapterIndex: number
  revision: number
  palette: ReadingPalette
}

function numericId(id: string) {
  const value = Number(id)
  return Number.isSafeInteger(value) && value > 0 ? value : (stableMusicBrainHash(id) & 0x7fffffff) || 1
}

/** A recurring theme for undirected books. The tonic and motif belong to the
 * book, while tempo, voicing and rhythmic motion vary by chapter/edition. */
export function localReadingScore(reading: LiveReading): MusicBrainScoreV1 {
  const bookId = numericId(reading.bookId)
  const themeSeed = stableMusicBrainHash(`theme:${reading.bookId}`) & 0x7fffffff
  const seed = defaultMusicBrainSeed(bookId, reading.chapterIndex, reading.revision)
  const theme = leitmotifForCharacter("book-theme", themeSeed)
  const minor = theme.intervals.some(step => step === 3 || step === 10)
  const score = musicBrainScoreForProceduralRecipe({
    rootMidi: 44 + themeSeed % 10,
    scale: minor ? "minor" : "major",
    preset: minor ? "warm_memory" : "quiet_observatory",
    bpm: 61 + seed % 12, bars: 10, density: 0.59, brightness: 0.42, movement: 0.55, seed,
  })
  return {
    ...score, bookId, chapterIndex: reading.chapterIndex, sourceRevision: reading.revision,
    leitmotifs: [theme],
    regions: [{ ...score.regions[0], id: "book-theme", characterIds: [theme.characterId] }],
  }
}

/** A reader may turn the page before the experience request resolves. Never
 * play a score left over from a different chapter, edition or book. */
export class LiveReadingRenderer {
  private current?: {
    key: string
    authored: MusicBrainScoreV1 | null
    render: ReturnType<typeof createLiveRegionRenderer>
  }

  render(reading: LiveReading, score: MusicBrainScoreV1 | null, regionId?: string) {
    const key = JSON.stringify([reading.bookId, reading.chapterIndex, reading.revision])
    // The experience endpoint already verifies edition and text hash. A score
    // revision refers to the direction project and may differ from the edition.
    const authored = score && String(score.bookId) === reading.bookId
      && score.chapterIndex === reading.chapterIndex
      ? score : null
    if (!this.current || this.current.key !== key || this.current.authored !== authored) {
      this.current = { key, authored, render: createLiveRegionRenderer(authored ?? localReadingScore(reading), !authored) }
    }
    return this.current.render(reading.palette, regionId)
  }

  clear() { this.current = undefined }
}
