import type { CSSProperties } from "react"
import { FONT_SIZE_PX, LINE_SPACING_VALUE, type Settings } from "@/context/SettingsContext"

export const readerFonts = {
  lora: "Lora, Georgia, serif",
  classic: "Georgia, 'Times New Roman', serif",
  sans: "Inter, system-ui, sans-serif",
}

export function readerType(settings: Settings): CSSProperties {
  return {
    fontFamily: readerFonts[settings.readingFace] ?? readerFonts.lora,
    lineHeight: LINE_SPACING_VALUE[settings.lineSpacing],
    fontSize: `${FONT_SIZE_PX[settings.fontSize] / 16}rem`,
  }
}

export function columnWidth(settings: Settings) {
  return settings.readingWidth === "narrow" ? "34rem" : settings.readingWidth === "wide" ? "52rem" : "43rem"
}

export function readerAccent(mode: Settings["readingMode"]) {
  return mode === "dawn" ? "#805023" : mode === "twilight" ? "#e0b9f5" : "#e6c589"
}

const vocabulary = {
  es: ["Índice", "Marcadores", "Guardar marcador", "Quitar marcador", "Marcador guardado", "Marcador eliminado", "Buscar por título o número", "Sin coincidencias", "Pulsa el marcador mientras lees para volver a un pasaje.", "Retomaste tu lectura", "No se pudo guardar en este dispositivo", "Límite de 64 marcadores por edición", "Tipografía", "Ancho de columna", "Estrecho", "Normal", "Amplio", "Sangría de primera línea", "Desde el inicio", "Solo en este dispositivo", "Tiempo restante estimado", "Lectura terminada", "Marcar lectura como terminada"],
  en: ["Contents", "Bookmarks", "Add bookmark", "Remove bookmark", "Bookmark saved", "Bookmark removed", "Search by title or number", "No matches", "Tap the bookmark while reading to return to a passage.", "Reading resumed", "Could not save on this device", "Limit of 64 bookmarks per edition", "Typeface", "Column width", "Narrow", "Regular", "Wide", "First line indent", "From the beginning", "On this device only", "Estimated time left", "Finished", "Mark as finished"],
  fr: ["Sommaire", "Signets", "Ajouter un signet", "Retirer le signet", "Signet ajouté", "Signet retiré", "Titre ou numéro", "Aucun résultat", "Utilisez le signet pour retrouver un passage.", "Lecture reprise", "Enregistrement impossible", "64 signets par édition", "Police", "Largeur", "Étroite", "Normale", "Large", "Retrait initial", "Depuis le début", "Sur cet appareil uniquement", "Temps restant estimé", "Lecture terminée", "Marquer comme lu"],
  de: ["Inhalt", "Lesezeichen", "Lesezeichen setzen", "Lesezeichen entfernen", "Lesezeichen gespeichert", "Lesezeichen entfernt", "Titel oder Nummer", "Keine Treffer", "Setze ein Lesezeichen, um eine Stelle wiederzufinden.", "Lesen fortgesetzt", "Speichern nicht möglich", "64 Lesezeichen je Ausgabe", "Schriftart", "Spaltenbreite", "Schmal", "Normal", "Breit", "Erstzeileneinzug", "Von Anfang an", "Nur auf diesem Gerät", "Geschätzte Restzeit", "Gelesen", "Als gelesen markieren"],
  it: ["Indice", "Segnalibri", "Aggiungi segnalibro", "Rimuovi segnalibro", "Segnalibro salvato", "Segnalibro rimosso", "Titolo o numero", "Nessun risultato", "Tocca il segnalibro per ritrovare un brano.", "Lettura ripresa", "Salvataggio non riuscito", "64 segnalibri per edizione", "Carattere", "Larghezza", "Stretta", "Normale", "Ampia", "Rientro prima riga", "Dall’inizio", "Solo su questo dispositivo", "Tempo restante stimato", "Lettura finita", "Segna come letto"],
  pt: ["Índice", "Marcadores", "Adicionar marcador", "Remover marcador", "Marcador salvo", "Marcador removido", "Título ou número", "Nenhum resultado", "Toque no marcador para voltar a uma passagem.", "Leitura retomada", "Não foi possível salvar", "64 marcadores por edição", "Fonte", "Largura", "Estreita", "Normal", "Larga", "Recuo da primeira linha", "Do início", "Só neste dispositivo", "Tempo restante estimado", "Leitura concluída", "Marcar como lido"],
  ja: ["目次", "しおり", "しおりを追加", "しおりを削除", "保存しました", "削除しました", "タイトルまたは番号", "見つかりません", "しおりを使って読み返す場所を記録します。", "読書を再開しました", "保存できませんでした", "各版につき64件まで", "書体", "行幅", "狭い", "標準", "広い", "字下げ", "最初から", "この端末のみ", "残り時間の目安", "読了", "読了にする"],
  zh: ["目录", "书签", "添加书签", "删除书签", "已保存书签", "已删除书签", "按标题或编号搜索", "没有结果", "阅读时点击书签即可标记段落。", "已继续阅读", "无法保存", "每个版本最多64个书签", "字体", "栏宽", "窄", "标准", "宽", "首行缩进", "从头开始", "仅此设备", "预计剩余时间", "已读完", "标为已读完"],
  ar: ["الفهرس", "العلامات", "إضافة علامة", "إزالة علامة", "حُفظت العلامة", "أُزيلت العلامة", "العنوان أو الرقم", "لا نتائج", "انقر على العلامة لحفظ موضع القراءة.", "استئناف القراءة", "تعذر الحفظ", "64 علامة لكل طبعة", "الخط", "عرض العمود", "ضيق", "عادي", "واسع", "مسافة بادئة", "من البداية", "على هذا الجهاز فقط", "الوقت المتبقي المقدر", "اكتملت القراءة", "تحديد كمقروء"],
} as const

export function readerCopy(language: Settings["language"]) {
  const [index, marks, add, remove, added, removed, search, none, empty, resumed, unavailable, limit, face, width, narrow, regular, wide, indent, restart, local, time, finished, finish] = vocabulary[language] ?? vocabulary.en
  return { index, marks, add, remove, added, removed, search, none, empty, resumed, unavailable, limit, face, width, narrow, regular, wide, indent, restart, local, time, finished, finish }
}
