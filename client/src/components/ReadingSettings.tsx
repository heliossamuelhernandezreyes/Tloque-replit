import AccessibleDialog from "./AccessibleDialog"
import { useSettings, READING_MODE_BG, READING_MODE_TEXT } from "@/context/SettingsContext"
import { readerCopy, readerFonts, readerType } from "@/lib/reader-design"
import { X } from "lucide-react"
import "./reader.css"

export default function ReadingSettings({ open, onClose, sample }: { open: boolean; onClose: () => void; sample?: string }) {
  const { settings, updateSetting, t } = useSettings()
  const copy = readerCopy(settings.language)
  const label = (key: string, item: string) => t(key + item[0].toUpperCase() + item.slice(1))
  return <AccessibleDialog open={open} onClose={onClose} title={t("sectionReading")} className="tq-read-dialog">
    <header className="tq-read-dialog-head">
      <h2>{t("sectionReading")}</h2>
      <button aria-label={t("closeAction")} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="tq-read-fields">
      {sample && <div aria-hidden="true" className="tq-read-sample" style={{ background: READING_MODE_BG[settings.readingMode], color: READING_MODE_TEXT[settings.readingMode] }}>
        <p dir="auto" style={readerType(settings)}>{sample}</p>
      </div>}
      <fieldset><legend>{t("backgroundLabel")}</legend>
        {(["night", "twilight", "dawn"] as const).map(mode => <button key={mode} aria-pressed={settings.readingMode === mode} onClick={() => updateSetting("readingMode", mode)} style={{ background: READING_MODE_BG[mode], color: READING_MODE_TEXT[mode] }}>{label("reading", mode)}</button>)}
      </fieldset>
      <fieldset><legend>{copy.face}</legend>
        {(["lora", "classic", "sans"] as const).map((face, i) => <button key={face} aria-pressed={settings.readingFace === face} onClick={() => updateSetting("readingFace", face)} style={{ fontFamily: readerFonts[face], fontSize: "1rem" }}>{["Lora", "Georgia", "Inter"][i]}</button>)}
      </fieldset>
      <fieldset><legend>{t("textSize")}</legend>
        {(["small", "medium", "large"] as const).map(size => <button key={size} aria-pressed={settings.fontSize === size} onClick={() => updateSetting("fontSize", size)}>{label("fontSize", size)}</button>)}
      </fieldset>
      <fieldset><legend>{t("spacingLabel")}</legend>
        {(["compact", "normal", "relaxed"] as const).map(space => <button key={space} aria-pressed={settings.lineSpacing === space} onClick={() => updateSetting("lineSpacing", space)}>{label("spacing", space)}</button>)}
      </fieldset>
      <fieldset><legend>{copy.width}</legend>
        {(["narrow", "regular", "wide"] as const).map(width => <button key={width} aria-pressed={settings.readingWidth === width} onClick={() => updateSetting("readingWidth", width)}>{copy[width]}</button>)}
      </fieldset>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm text-zinc-100">
        {copy.indent}
        <input type="checkbox" checked={settings.readingIndent} onChange={e => updateSetting("readingIndent", e.target.checked)} className="h-5 w-5 accent-amber-200" />
      </label>
    </div>
  </AccessibleDialog>
}
