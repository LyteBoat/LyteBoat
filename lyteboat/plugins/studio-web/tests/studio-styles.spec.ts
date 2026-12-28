import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const CLIENT = fileURLToPath(new URL('../src/client/', import.meta.url))

/** The commit of lyteboat-nano the stylesheets other than `ontology.css` are copied from, and their sha256; a sync updates both. */
const NANO_COMMIT = '506c03d'
/** The commit `ontology.css` is copied from: the ontology page is newer than the other stylesheets kept here. */
const NANO_ONTOLOGY_COMMIT = '4cef355'
const NANO_STYLESHEETS = {
  'agentOverview.css': '50a4047489d9735c4f98107fab75eb50474e263bbffc4f8a4c6b0c1f5bd82a8c',
  'evals.css': '4b46f0441aea78a6860f309629b484dec0fdea2e5f48f66d514659801e987810',
  'flywheel.css': '9e167bb7155e41c331dc2348be770057e2f489ce9bddd808b8f1439cb9502513',
  'index.css': '92163bf9b402eda398d9313bf2bc0dda96964fdceb9f607c4e696ba9f5341ed7',
  'ontology.css': 'cbbea6b1ce7931cb185e1d0881b16fab1a5fa8c128761ee55bcb50b3cfb9c0d5',
  'overview.css': 'f4f8a8c963f32efec52795f1b98ad1f8b76e14f32311828949314d98d6e7dc98',
}

function stylesheet(path: string): string {
  return readFileSync(`${CLIENT}${path}`, 'utf8')
}

/** Every complete selector of a stylesheet's rules, those inside `@media` and `@layer` too, whitespace collapsed. */
function selectorsOf(css: string): string[] {
  const text = css.replaceAll(/\/\*[\s\S]*?\*\//gu, '')
  return [...text.matchAll(/([^{};]+)\{/gu)]
    .map(([, prelude = '']) => prelude.trim())
    .filter(prelude => !prelude.startsWith('@'))
    // Commas inside `:is(…)` belong to the selector.
    .flatMap(prelude => prelude.split(/,(?![^(]*\))/u))
    .map(selector => selector.trim().replaceAll(/\s+/gu, ' '))
}

test(`the stylesheets under nano/ are those of lyteboat-nano ${NANO_COMMIT}, ontology.css that of ${NANO_ONTOLOGY_COMMIT}, byte for byte`, () => {
  const digests = Object.fromEntries(readdirSync(`${CLIENT}nano`).map(name => [name, createHash('sha256').update(readFileSync(`${CLIENT}nano/${name}`)).digest('hex')]))

  expect(digests).toEqual(NANO_STYLESHEETS)
})

/** A stylesheet without its `@keyframes` blocks, whose `from` and `30%` are no selectors. */
function withoutKeyframes(css: string): string {
  return css.replaceAll(/@keyframes [\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*\s*\}/gu, '')
}

const classesOf = (selector: string): string[] => selector.match(/\.[A-Za-z_][\w-]*/gu) ?? []
const keyframesOf = (css: string): string[] => [...css.matchAll(/@keyframes ([\w-]+)/gu)].map(([, name = '']) => name)

test('every rule of a stylesheet of lyteboat\'s own names a class nano does not have, and redefines no keyframes of nano', () => {
  const nano = Object.keys(NANO_STYLESHEETS).map(name => stylesheet(`nano/${name}`))
  const nanoClasses = new Set(nano.flatMap(css => classesOf(css)))
  const nanoKeyframes = new Set(nano.flatMap(keyframesOf))
  const own = readdirSync(CLIENT).filter(name => name.endsWith('.css'))

  const restyled = own.flatMap(name => selectorsOf(withoutKeyframes(stylesheet(name)))
    .filter(selector => classesOf(selector).every(className => nanoClasses.has(className)))
    .map(selector => `${name}: ${selector}`))
  const redefined = own.flatMap(name => keyframesOf(stylesheet(name)).filter(keyframes => nanoKeyframes.has(keyframes)))

  expect(nanoClasses).toContain('.agent-radar-card')
  expect(own.every(name => name.startsWith('studio-lyteboat-'))).toBe(true)
  expect(restyled).toEqual([])
  expect(redefined).toEqual([])
})
