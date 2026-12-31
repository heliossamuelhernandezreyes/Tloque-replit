import { accountStorage as localStorage } from "@/lib/account-context"
import { useEffect, useMemo, useRef, useState } from "react"
import { Check, Pause, Play, Download, ExternalLink, Headphones, Loader2, Music2, Volume2, VolumeX } from "lucide-react"
import { useMusic } from "@/audio/MusicProvider"
import { musicCueFor, type ChapterAudioAssignment } from "@/audio/catalog"
import type { MusicBrainAudioLayer, MusicBrainScoreV1 } from "@shared/music-brain"
import type { MusicCue } from "@/audio/MusicEngine"
import { useSettings } from "@/context/SettingsContext"
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"

import type { ReadingPalette } from "@shared/music-brain-renderer"

type Preference = "live" | "tloque" | "spotify" | "off"
const palettes: ReadingPalette[] = ["scene", "piano", "strings", "woodwinds"]
const liveLabels = {
  es: ["Música en vivo", "Tu dispositivo toca la partitura sin descargar pistas.", "Escena", "Piano", "Cuerdas", "Maderas", "Tocar", "Pausar", "Reanudar", "No se pudo iniciar el sintetizador. Toca para reintentar."],
  en: ["Live music", "Your device plays the score without downloading tracks.", "Scene", "Piano", "Strings", "Winds", "Play", "Pause", "Resume", "Couldn’t start the synthesizer. Tap to retry."],
  pt: ["Música ao vivo", "Seu dispositivo toca a partitura sem baixar faixas.", "Cena", "Piano", "Cordas", "Sopros", "Tocar", "Pausar", "Retomar", "Toque para tentar iniciar o sintetizador de novo."],
  fr: ["Musique en direct", "Votre appareil joue la partition sans télécharger de pistes.", "Scène", "Piano", "Cordes", "Bois", "Jouer", "Pause", "Reprendre", "Touchez pour relancer le synthétiseur."],
  de: ["Live-Musik", "Dein Gerät spielt die Musik ohne Audiodownload.", "Szene", "Klavier", "Streicher", "Holzbläser", "Start", "Pause", "Weiter", "Tippe, um den Synthesizer erneut zu starten."],
  it: ["Musica dal vivo", "Il dispositivo suona la partitura senza scaricare brani.", "Scena", "Piano", "Archi", "Legni", "Suona", "Pausa", "Riprendi", "Tocca per riavviare il sintetizzatore."],
  ja: ["ライブ演奏", "楽曲をダウンロードせずに端末で演奏します。", "場面", "ピアノ", "弦楽器", "木管", "再生", "一時停止", "再開", "タップして再試行してください。"],
  zh: ["实时演奏", "设备根据乐谱演奏，无需下载音轨。", "场景", "钢琴", "弦乐", "木管", "播放", "暂停", "继续", "点击重试启动合成器。"],
  ar: ["موسيقى حية", "يعزف جهازك النوتة دون تنزيل مقاطع صوتية.", "المشهد", "بيانو", "وتريات", "نفخ", "تشغيل", "إيقاف مؤقت", "متابعة", "اضغط لإعادة تشغيل الآلة."],
} as const

const copy = {
  es: { title: "Audio de lectura", description: "Tú eliges. Nada se reproduce automáticamente.", tloque: "Original Tloque", original: "Fonoteca y síntesis de la obra", spotify: "Recomendación del autor", external: "Se abre fuera de Tloque", off: "Sin música", silence: "Lectura en silencio", volume: "Volumen", download: "Guardar fonoteca", saved: "Disponible sin conexión", procedural: "No necesita descarga", unavailable: "El audio no pudo iniciar; revisa la conexión o guarda la fonoteca.", blocked: "Toca Original Tloque para desbloquear el audio.", native: "Acústico nativo", hybrid: "Acústico con apoyo sintético", synth: "Síntesis de respaldo" },
  en: { title: "Reading audio", description: "You choose. Nothing plays automatically.", tloque: "Tloque Original", original: "The work's library and synthesis", spotify: "Author recommendation", external: "Opens outside Tloque", off: "No music", silence: "Silent reading", volume: "Volume", download: "Save module", saved: "Available offline", procedural: "No download needed" },
  pt: { title: "Áudio de leitura", description: "Você escolhe. Nada toca automaticamente.", tloque: "Original Tloque", original: "Fonoteca e síntese da obra", spotify: "Recomendação do autor", external: "Abre fora do Tloque", off: "Sem música", silence: "Leitura silenciosa", volume: "Volume", download: "Salvar módulo", saved: "Disponível offline", procedural: "Não requer download" },
  fr: { title: "Audio de lecture", description: "Vous choisissez. Rien ne démarre automatiquement.", tloque: "Original Tloque", original: "Phonothèque et synthèse de l’œuvre", spotify: "Recommandation de l’auteur", external: "S’ouvre hors de Tloque", off: "Sans musique", silence: "Lecture silencieuse", volume: "Volume", download: "Enregistrer le module", saved: "Disponible hors ligne", procedural: "Aucun téléchargement" },
  de: { title: "Leseaudio", description: "Du entscheidest. Nichts startet automatisch.", tloque: "Tloque Original", original: "Fonothek und Synthese des Werks", spotify: "Empfehlung des Autors", external: "Öffnet außerhalb von Tloque", off: "Keine Musik", silence: "Stilles Lesen", volume: "Lautstärke", download: "Modul speichern", saved: "Offline verfügbar", procedural: "Kein Download nötig" },
  it: { title: "Audio di lettura", description: "Scegli tu. Nulla parte automaticamente.", tloque: "Originale Tloque", original: "Fonoteca e sintesi dell’opera", spotify: "Consiglio dell’autore", external: "Si apre fuori da Tloque", off: "Senza musica", silence: "Lettura silenziosa", volume: "Volume", download: "Salva modulo", saved: "Disponibile offline", procedural: "Nessun download" },
  ja: { title: "読書オーディオ", description: "選択するまで自動再生されません。", tloque: "Tloque オリジナル", original: "作品の音源と合成", spotify: "作者のおすすめ", external: "Tloque の外で開きます", off: "音楽なし", silence: "静かに読む", volume: "音量", download: "モジュールを保存", saved: "オフライン利用可", procedural: "ダウンロード不要" },
  zh: { title: "阅读音频", description: "由你选择，不会自动播放。", tloque: "Tloque 原声", original: "作品音库与合成", spotify: "作者推荐", external: "将在 Tloque 外打开", off: "无音乐", silence: "安静阅读", volume: "音量", download: "保存模块", saved: "可离线使用", procedural: "无需下载" },
  ar: { title: "صوت القراءة", description: "أنت تختار، ولا يبدأ شيء تلقائياً.", tloque: "Tloque الأصلي", original: "مكتبة العمل وتوليفه", spotify: "توصية المؤلف", external: "يفتح خارج Tloque", off: "بلا موسيقى", silence: "قراءة صامتة", volume: "مستوى الصوت", download: "حفظ الوحدة", saved: "متاح دون اتصال", procedural: "لا يحتاج إلى تنزيل" },
} as const

export default function ReaderAudioMenu({
  bookId,
  chapterIndex,
  revision,
  soundtrack,
  musicBrain,
  audioLayers = [],
  spotifyLink,
  accent,
  iconColor,
}: {
  bookId: string | number
  chapterIndex: number
  revision: number
  soundtrack: ChapterAudioAssignment | null
  musicBrain?: MusicBrainScoreV1 | null
  audioLayers?: readonly MusicBrainAudioLayer[]
  spotifyLink?: string
  accent: string
  iconColor: string
}) {
  const { settings, updateSetting } = useSettings()
  const language = settings.language as keyof typeof copy
  const text = copy[language] ?? copy.es
  const runtimeText = {
    unavailable: "unavailable" in text ? text.unavailable : copy.es.unavailable,
    blocked: "blocked" in text ? text.blocked : copy.es.blocked,
    native: "native" in text ? text.native : copy.es.native,
    hybrid: "hybrid" in text ? text.hybrid : copy.es.hybrid,
    synth: "synth" in text ? text.synth : copy.es.synth,
  }
  const live = liveLabels[language] ?? liveLabels.es
  const [open, setOpen] = useState(false)
  const music = useMusic(open)
  const preferenceKey = `tloque_audio_preference_${bookId}`
  const [preference, setPreference] = useState<Preference>(() => {
    const stored = localStorage.getItem(preferenceKey)
    return stored === "live" || stored === "tloque" || stored === "spotify" || stored === "off" ? stored : "off"
  })
  const paletteKey = `${preferenceKey}_palette`
  const [palette, setPalette] = useState<ReadingPalette>(() => {
    const saved = localStorage.getItem(paletteKey)
    return palettes.find(item => item === saved) ?? "scene"
  })
  const [activated, setActivated] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [cached, setCached] = useState(false)
  const [downloadError, setDownloadError] = useState("")
  const lastCueKey = useRef("")
  const resource = soundtrack?.asset.sourceType === "soundfont" ? soundtrack.asset.packUrl : soundtrack?.asset.url || ""
  const tloqueCue = useMemo<MusicCue | null>(() => {
    if (soundtrack) return musicCueFor(soundtrack.asset, {
      volume: soundtrack.volume,
      loop: soundtrack.loop,
      crossfadeSeconds: soundtrack.crossfadeSeconds,
    })
    if (!musicBrain) return null
    return {
      id: -(musicBrain.bookId * 1_000 + musicBrain.chapterIndex + 1),
      title: "Music Brain",
      artist: "Tloque",
      sourceType: "procedural",
      loop: true,
      volume: 0.35,
      crossfadeSeconds: musicBrain.regions[0]?.transitionSeconds ?? 8,
    }
  }, [musicBrain, soundtrack])

  const liveKey = `live:${bookId}:${chapterIndex}:${revision}:${palette}`
  const liveCue = useMemo<MusicCue>(() => ({
    id: -(chapterIndex + 1), title: live[0], artist: "Tloque",
    sourceType: "procedural", volume: 0.92, loop: true, crossfadeSeconds: 1.45,
    liveReading: { bookId: String(bookId), chapterIndex, revision, palette },
  }), [bookId, chapterIndex, revision, palette, live])

  useEffect(() => {
    if (!activated || !settings.musicEnabled) return
    if (preference === "live") {
      if (lastCueKey.current === liveKey) return
      if (music.state === "paused") {
        lastCueKey.current = ""
        setActivated(false)
        music.stop()
        return
      }
      lastCueKey.current = liveKey
      music.playCue(liveCue)
      return
    }
    if (preference !== "tloque") return
    if (!tloqueCue) {
      if (lastCueKey.current) { lastCueKey.current = ""; music.stop() }
      return
    }
    const cueKey = soundtrack
      ? `${soundtrack.assetId}:${soundtrack.updatedAt || ""}`
      : `music-brain:${chapterIndex}:${musicBrain?.sourceRevision ?? 0}`
    if (lastCueKey.current === cueKey) return
    lastCueKey.current = cueKey
    music.playCue(tloqueCue)
  }, [activated, preference, settings.musicEnabled, liveKey, liveCue, chapterIndex, music.state, music.stop, music.playCue,
    soundtrack?.assetId, soundtrack?.updatedAt, musicBrain?.sourceRevision, tloqueCue])

  useEffect(() => {
    if (!open || preference === "live") return
    let active = true
    setCached(false)
    if (musicBrain || (resource && soundtrack?.asset.sourceType !== "procedural")) {
      void import("@/audio/AudioResourceCache").then(cache => musicBrain
        ? cache.isMusicBrainScoreCached(musicBrain, audioLayers)
        : cache.isAudioResourceCached(resource)
      ).then(value => active && setCached(value)).catch(() => {})
    }
    return () => { active = false }
  }, [open, preference, resource, soundtrack?.asset.sourceType, musicBrain, audioLayers])

  const selected = useMemo(() => preference === "live" ? live[0] : preference === "tloque" && tloqueCue
    ? `${tloqueCue.title}${tloqueCue.artist ? ` · ${tloqueCue.artist}` : ""}`
    : preference === "spotify" ? text.spotify : text.off, [preference, tloqueCue, text.off, text.spotify, live])

  function remember(next: Preference) {
    setPreference(next)
    localStorage.setItem(preferenceKey, next)
  }

  function chooseLive(next: ReadingPalette) {
    remember("live")
    setPalette(next)
    localStorage.setItem(paletteKey, next)
    setActivated(true)
    updateSetting("musicEnabled", true)
    lastCueKey.current = `live:${bookId}:${chapterIndex}:${revision}:${next}`
    music.playCue({ ...liveCue, liveReading: { ...liveCue.liveReading!, palette: next } })
  }

  function chooseTloque() {
    if (!tloqueCue) return
    remember("tloque")
    setActivated(true)
    updateSetting("musicEnabled", true)
    lastCueKey.current = soundtrack
      ? `${soundtrack.assetId}:${soundtrack.updatedAt || ""}`
      : `music-brain:${chapterIndex}:${musicBrain?.sourceRevision ?? 0}`
    music.playCue(tloqueCue)
    setOpen(false)
  }

  function chooseSpotify() {
    if (!spotifyLink) return
    remember("spotify")
    music.stop()
    window.open(spotifyLink, "_blank", "noopener,noreferrer")
    setOpen(false)
  }

  function chooseOff() {
    remember("off")
    music.stop()
    setOpen(false)
  }

  async function download() {
    if ((!resource && !musicBrain) || downloading) return
    setDownloading(true)
    setDownloadError("")
    try {
      const { cacheAudioResource, cacheMusicBrainScoreResources } = await import("@/audio/AudioResourceCache")
      if (musicBrain) await cacheMusicBrainScoreResources(musicBrain, undefined, audioLayers)
      else await cacheAudioResource(resource, soundtrack?.asset.sourceType === "soundfont" ? soundtrack.asset.packSha256 : "")
      setCached(true)
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "No se pudo guardar el audio")
    } finally {
      setDownloading(false)
    }
  }

  const active = music.state === "playing" || music.state === "crossfading" || music.state === "loading"
  const onLive = preference === "live" && activated && settings.musicEnabled
  const performing = onLive && active
  const paused = onLive && music.state === "paused" && settings.musicEnabled
  const action = performing ? live[7] : paused ? live[8] : live[6]
  const optionClass = "flex w-full items-center gap-3 rounded-xl border border-white/[.07] bg-white/[.025] p-3 text-left"
  return (
    <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
      <DrawerTrigger asChild>
        <button data-testid="reader-audio" data-state={music.state} className="grid min-h-11 min-w-11 place-items-center p-2 transition-colors" style={{ color: active ? accent : iconColor }} title={selected} aria-label={text.title}>
          <Headphones className="h-4 w-4" />
        </button>
      </DrawerTrigger>
      <DrawerContent overlayClassName="z-[620]" className="z-[625] max-h-[94dvh] border-white/10 bg-zinc-950 text-zinc-100">
        <div className="mx-auto w-full max-w-lg overflow-y-auto overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))]">
          <DrawerHeader className="text-left">
            <DrawerTitle className="text-base">{text.title}</DrawerTitle>
            <DrawerDescription className="text-xs text-zinc-400">{text.description}</DrawerDescription>
          </DrawerHeader>
          <div className="space-y-2 px-4">
            <section data-testid="live-reader" data-state={onLive ? music.state : "idle"}
              data-engine={onLive && music.cue?.orchestralSynthesis ? "synth" : undefined}
              data-chapter={music.cue?.liveReading?.chapterIndex}
              className="rounded-xl border border-white/10 bg-white/[.035] p-3" style={onLive ? { borderColor: `${accent}75` } : undefined}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">{live[0]}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">{live[1]}</p>
                </div>
                <button data-testid="live-play" aria-label={`${action} · ${live[0]}`}
                  className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-zinc-100 px-3 text-sm font-semibold text-zinc-950"
                  onClick={() => performing || paused ? music.toggle() : chooseLive(palette)}>
                  {performing ? <Pause size={15} /> : <Play size={15} />}{action}
                </button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1 min-[460px]:grid-cols-4" role="group" aria-label={live[0]}>
                {palettes.map((item, index) => (
                  <button key={item} data-testid={`live-${item}`} aria-pressed={item === palette}
                    className="min-h-11 rounded-lg bg-black/25 px-1 text-sm text-zinc-300 aria-pressed:bg-white/15 aria-pressed:font-semibold aria-pressed:text-white"
                    onClick={() => { if (item !== palette || !performing) chooseLive(item) }}>
                    {live[index + 2]}
                  </button>
                ))}
              </div>
              {onLive && music.state === "playing" && music.cue?.sourceType === "procedural" && (
                <p role="status" className="mt-2 text-xs text-zinc-300">{text.silence}</p>
              )}
              {onLive && (music.state === "error" || music.state === "blocked") && <p role="alert" className="mt-2 text-xs text-amber-200">{live[9]}</p>}
            </section>
            {tloqueCue && (
              <button onClick={chooseTloque} className={optionClass} style={preference === "tloque" ? { borderColor: `${accent}55`, background: `${accent}0d` } : undefined}>
                <Music2 className="h-4 w-4 shrink-0" style={{ color: accent }} />
                <span className="min-w-0 flex-1"><span className="block text-xs font-medium">{text.tloque}</span><span className="mt-0.5 block truncate text-xs text-zinc-400">{tloqueCue.title} · {text.original}</span></span>
                {preference === "tloque" && <Check className="h-4 w-4" style={{ color: accent }} />}
              </button>
            )}
            {downloadError && <p className="px-1 text-center text-xs text-red-300/70">{downloadError}</p>}
            {!onLive && music.state === "error" && <p className="px-1 text-center text-xs text-red-300/70">{runtimeText.unavailable}</p>}
            {!onLive && music.state === "blocked" && <p className="px-1 text-center text-xs text-amber-200/70">{runtimeText.blocked}</p>}
            {!onLive && music.cue?.playbackTier && <p className="px-1 text-center text-xs text-zinc-400">{music.cue.orchestralSynthesis ? (language === "en" ? "Orchestral synthesis" : "Síntesis orquestal") : runtimeText[music.cue.playbackTier]}</p>}
            {spotifyLink && (
              <button onClick={chooseSpotify} className={optionClass} style={preference === "spotify" ? { borderColor: `${accent}55`, background: `${accent}0d` } : undefined}>
                <ExternalLink className="h-4 w-4 shrink-0" style={{ color: accent }} />
                <span className="min-w-0 flex-1"><span className="block text-xs font-medium">{text.spotify}</span><span className="mt-0.5 block text-xs text-zinc-400">Spotify · {text.external}</span></span>
                {preference === "spotify" && <Check className="h-4 w-4" style={{ color: accent }} />}
              </button>
            )}
            <button data-testid="music-off" onClick={chooseOff} className={optionClass} style={preference === "off" ? { borderColor: `${accent}55`, background: `${accent}0d` } : undefined}>
              <VolumeX className="h-4 w-4 shrink-0 text-zinc-400" />
              <span className="min-w-0 flex-1"><span className="block text-xs font-medium">{text.off}</span><span className="mt-0.5 block text-xs text-zinc-400">{text.silence}</span></span>
              {preference === "off" && <Check className="h-4 w-4" style={{ color: accent }} />}
            </button>

            <div className="mt-3 rounded-xl border border-white/[.07] bg-black/20 p-3">
              <label className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-400"><Volume2 className="h-3.5 w-3.5" />{text.volume}<span className="ml-auto">{Math.round(settings.musicVolume * 100)}%</span></label>
              <input data-vaul-no-drag="" aria-label={text.volume} style={{ accentColor: accent }} className="mt-2 min-h-11 w-full touch-pan-y" type="range" min={0} max={1} step={0.05} value={settings.musicVolume} onChange={event => updateSetting("musicVolume", Number(event.target.value))} />
            </div>

            {preference !== "live" && tloqueCue && (
              soundtrack?.asset.sourceType === "procedural" && !musicBrain
                ? <p className="px-1 py-2 text-center text-xs text-emerald-300/55">{text.procedural}</p>
                : (resource || musicBrain) && <button onClick={() => void download()} disabled={cached || downloading} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/[.07] text-xs text-zinc-400 disabled:text-emerald-300/55">
                    {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : cached ? <Check className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                    {cached ? text.saved : text.download}{!cached && soundtrack?.asset.packBytes ? ` · ${(soundtrack.asset.packBytes / 1_048_576).toFixed(1)} MB` : ""}
                  </button>
            )}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  )
}
