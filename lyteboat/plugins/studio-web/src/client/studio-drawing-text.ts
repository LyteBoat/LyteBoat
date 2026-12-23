/**
 * Text measuring for the drawings: SVG text neither wraps nor clips by itself.
 * @module @lyteboat/studio-web/client/studio-drawing-text
 */

const STUDIO_COUNT_FORMAT = new Intl.NumberFormat('zh-CN')

/** A count with its thousands grouped. */
export function studioDrawingCount(count: number): string {
  return STUDIO_COUNT_FORMAT.format(count)
}

function charWidth(char: string, fontSize: number): number {
  return (char.codePointAt(0) ?? 0) > 0x2e7f ? fontSize : fontSize * 0.6
}

/** An upper estimate of a text's width in px, good enough to place the next label. */
export function studioDrawingTextWidth(text: string, fontSize: number): number {
  return [...text].reduce((total, char) => total + charWidth(char, fontSize), 0)
}

/** `text`, cut with `…` when it is wider than `maxWidth`. */
export function studioDrawingFitText(text: string, fontSize: number, maxWidth: number): string {
  if (studioDrawingTextWidth(text, fontSize) <= maxWidth) return text
  let fitted = ''
  let width = fontSize
  for (const char of text) {
    width += charWidth(char, fontSize)
    if (width > maxWidth) break
    fitted += char
  }
  return `${fitted}…`
}
