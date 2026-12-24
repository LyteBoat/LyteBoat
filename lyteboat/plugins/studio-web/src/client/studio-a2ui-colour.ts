/**
 * A card's colours in the Studio's two themes. A card is written for the light
 * theme, so there every colour is the card's own. In the dark theme its text
 * colours are lightened and its fills darkened, hue and chroma kept, so text
 * stays readable on the dark surface and a brand colour stays that colour. The
 * browser does the arithmetic: `light-dark()` follows the page's
 * `color-scheme`, so a theme switch redraws nothing.
 * @module @lyteboat/studio-web/client/studio-a2ui-colour
 */

/** Text and icons: the darker the colour, the further it is lightened; white stays white. */
export function studioA2uiInk(colour: string | undefined): string | undefined {
  return studioA2uiThemed(colour, 'max(l, calc(1 - 0.4 * l))')
}

/** Backgrounds and borders: light ones turn dark, dark and strongly coloured ones stay, but a strong colour as light as yellow turns dark too. */
export function studioA2uiFill(colour: string | undefined): string | undefined {
  return studioA2uiThemed(colour, 'min(l, max(calc(1.24 - l), min(calc(1.24 - l + 3 * c), calc(2.1 - 2 * l))))')
}

function studioA2uiThemed(colour: string | undefined, darkLightness: string): string | undefined {
  // The Studio's own tokens follow the theme already, and a gradient is no colour to compute from.
  if (colour === undefined || colour.startsWith('var(') || colour.includes('gradient(')) return colour
  return `light-dark(${colour}, oklch(from ${colour} ${darkLightness} c h))`
}
