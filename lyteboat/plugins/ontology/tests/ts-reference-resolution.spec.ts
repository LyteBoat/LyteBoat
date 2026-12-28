import { expect, test } from 'vitest'
import { buildTsCodeGraph } from '../src/code-graph/index.ts'
import { tsCodeEdgesOfKind, writeTsCodeFiles } from './ts-code-graph-files.ts'

function graphOf(files: Record<string, string>) {
  return buildTsCodeGraph([writeTsCodeFiles(files)])
}

test('buildTsCodeGraph resolves imports that write the source extension, the emitted one, none, or a directory', () => {
  const graph = graphOf({
    'main.ts': `
      import { a } from './lib-a.ts'
      import { b } from './lib-b.js'
      import { c } from './lib-c'
      import { d } from './pack'
      export const all = [a(), b(), c(), d()]
    `,
    'lib-a.ts': 'export function a() {}\n',
    'lib-b.ts': 'export function b() {}\n',
    'lib-c.mts': 'export function c() {}\n',
    'pack/index.ts': 'export function d() {}\n',
  })

  expect(tsCodeEdgesOfKind(graph, 'imports')).toEqual([
    'main -> lib-a', 'main -> lib-a.a', 'main -> lib-b', 'main -> lib-b.b', 'main -> lib-c', 'main -> lib-c.c', 'main -> pack.index', 'main -> pack.index.d',
  ])
  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual(['main.all -> lib-a.a', 'main.all -> lib-b.b', 'main.all -> lib-c.c', 'main.all -> pack.index.d'])
  expect(graph.unresolvedReferences).toEqual([])
})

test('buildTsCodeGraph follows re-exports to the defining node', () => {
  const graph = graphOf({
    'main.ts': `
      import { rule, renamed, starred, rules } from './index.ts'
      import pick from './index.ts'
      export function use() { return [rule(), renamed(), starred(), rules.rule(), pick()] }
    `,
    'index.ts': `
      import { local } from './rules.ts'
      export { rule } from './rules.ts'
      export { local as renamed }
      export * from './more.ts'
      export * as rules from './rules.ts'
      export { default } from './more.ts'
    `,
    'rules.ts': 'export function rule() {}\nexport function local() {}\n',
    'more.ts': 'export const starred = () => 1\nexport default function chosen() {}\n',
  })

  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual(['main.use -> more.chosen', 'main.use -> more.starred', 'main.use -> rules.local', 'main.use -> rules.rule'])
  expect(graph.outgoingEdges('main', ['imports']).map(edge => edge.targetId)).toEqual(['index', 'rules.rule', 'rules.local', 'more.starred', 'rules', 'index', 'more.chosen'])
  expect(graph.unresolvedReferences).toEqual([])
})

test('buildTsCodeGraph reports names from outside the roots as external, with the specifier and name', () => {
  const graph = graphOf({
    'main.ts': `
      import axios from 'axios'
      import * as http from 'node:http'
      import { z } from 'zod'
      import { helper } from '../outside.ts'
      export async function load() {
        http.request('x')
        helper()
        const loaded = await import('undici')
        return [await axios.get('x'), await fetch('y'), z.string(), loaded]
      }
    `,
  })

  expect(graph.edges.filter(edge => edge.kind !== 'contains')).toEqual([])
  expect(graph.unresolvedReferences.map(reference => `${reference.kind} ${reference.name} ${reference.isExternal} ${reference.importTarget}`)).toEqual([
    'imports axios#default true axios#default',
    'imports node:http#* true node:http#*',
    'imports zod#z true zod#z',
    'imports ../outside.ts#helper true ../outside.ts#helper',
    'imports undici#* true undici#*',
    'calls http.request true node:http#request',
    'calls helper true ../outside.ts#helper',
    'calls axios.get true axios#default.get',
    'calls fetch true globalThis#fetch',
    'calls z.string true zod#z.string',
  ])
})

test('buildTsCodeGraph reports a name a scanned module does not export as unresolved, not external', () => {
  const graph = graphOf({ 'main.ts': 'import { missing } from \'./rules.ts\'\nexport const used = missing()\n', 'rules.ts': 'const hidden = 1\n' })

  expect(graph.unresolvedReferences).toEqual([
    { sourceId: 'main', name: './rules.ts#missing', kind: 'imports', line: 1, isExternal: false, importTarget: '' },
    { sourceId: 'main.used', name: 'missing', kind: 'declares', line: 2, isExternal: false, importTarget: '' },
  ])
})

test('buildTsCodeGraph leaves a circular re-export unresolved', () => {
  const graph = graphOf({
    'a.ts': 'export { loop } from \'./b.ts\'\n',
    'b.ts': 'export { loop } from \'./a.ts\'\n',
    'main.ts': 'import { loop } from \'./a.ts\'\nexport function use() { loop() }\n',
  })

  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual([])
  expect(graph.unresolvedReferences.filter(reference => reference.sourceId === 'main.use')).toEqual([
    { sourceId: 'main.use', name: 'loop', kind: 'calls', line: 2, isExternal: false, importTarget: '' },
  ])
})

test('buildTsCodeGraph resolves this, inherited, and super calls to the method they reach', () => {
  const graph = graphOf({
    'shapes.ts': `
      export class Shape {
        constructor() { this.reset() }
        reset() {}
        area() { return 0 }
        static unit() { return new this() }
        static make() { return this.unit() }
      }
      export class Square extends Shape {
        constructor() { super() }
        area() { return super.area() + this.side() }
        side() { return 1 }
        describe() { return [this.area(), this.reset()].map(() => this.side()) }
      }
    `,
  })

  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual([
    'shapes.Shape.constructor -> shapes.Shape.reset',
    'shapes.Shape.make -> shapes.Shape.unit',
    'shapes.Square.area -> shapes.Shape.area',
    'shapes.Square.area -> shapes.Square.side',
    'shapes.Square.constructor -> shapes.Shape.constructor',
    'shapes.Square.describe -> shapes.Shape.reset',
    'shapes.Square.describe -> shapes.Square.area',
    'shapes.Square.describe -> shapes.Square.side',
  ])
  expect(tsCodeEdgesOfKind(graph, 'extends')).toEqual(['shapes.Square -> shapes.Shape'])
  expect(tsCodeEdgesOfKind(graph, 'instantiates')).toEqual(['shapes.Shape.unit -> shapes.Shape'])
})

test('buildTsCodeGraph resolves a method call through the receiver\'s annotation, assigned value, or attribute', () => {
  const graph = graphOf({
    'repo.ts': `
      export class Repo { save() {} }
      export function openRepo(): Repo { return new Repo() }
      export async function loadRepo(): Promise<Repo> { return new Repo() }
    `,
    'service.ts': `
      import { Repo, loadRepo, openRepo } from './repo.ts'
      const shared = new Repo()
      export class Service {
        private spare: Repo | undefined
        private made
        constructor(private readonly repo: Repo, fallback?: Repo) { this.made = fallback ?? new Repo() }
        viaProperty() { this.repo.save() }
        viaDeclared() { this.spare?.save() }
        viaAssigned() { this.made.save() }
      }
      export function viaParameter(repo: Repo | null) { repo!.save() }
      export function viaLocal() { const local = new Repo(); local.save() }
      export function viaReturn() { openRepo().save() }
      export async function viaAwait() { const loaded = await loadRepo(); loaded.save() }
      export function viaModuleVariable() { shared.save() }
      export function viaCast(value: unknown) { (value as Repo).save() }
      export function notAwaited() { loadRepo().save() }
      export function mixed(flag: boolean) { const either = flag ? new Repo() : new Service(shared); either.save() }
    `,
  })

  expect(graph.incomingEdges('repo.Repo.save', ['calls']).map(edge => edge.sourceId)).toEqual([
    'service.Service.viaProperty', 'service.Service.viaDeclared', 'service.Service.viaAssigned', 'service.viaParameter', 'service.viaLocal',
    'service.viaReturn', 'service.viaAwait', 'service.viaModuleVariable', 'service.viaCast',
  ])
  expect(graph.unresolvedReferences.filter(reference => reference.kind === 'calls').map(reference => `${reference.sourceId} ${reference.name}`)).toEqual([
    'service.notAwaited loadRepo().save',
    'service.mixed either.save',
  ])
})

test('buildTsCodeGraph lets a local name shadow a module function', () => {
  const graph = graphOf({
    'shadow.ts': `
      export function notify() {}
      export function direct() { notify() }
      export function shadowed(notify: () => void) { notify() }
      export function looped(handlers: (() => void)[]) { for (const notify of handlers) notify() }
    `,
  })

  expect(tsCodeEdgesOfKind(graph, 'calls')).toEqual(['shadow.direct -> shadow.notify'])
})

test('buildTsCodeGraph records neither an edge nor an unresolved reference for the language\'s own names', () => {
  const graph = graphOf({
    'plain.ts': `
      export function plain(values: number[]) {
        console.log(Math.max(...values), JSON.stringify(values), 'a,b'.split(','), [1].concat(values), new Map<string, number>())
        return undeclared(values)
      }
    `,
  })

  expect(graph.edges.filter(edge => edge.kind !== 'contains')).toEqual([])
  expect(graph.unresolvedReferences).toEqual([{ sourceId: 'plain.plain', name: 'undeclared', kind: 'calls', line: 4, isExternal: false, importTarget: '' }])
})

test('buildTsCodeGraph records a reference for every segment of a name chain that resolves to a node', () => {
  const graph = graphOf({
    'theme.ts': `
      export class Palette { accent = 'blue' }
      export const THEME = new Palette()
      export function handler() {}
      export enum Channel { App }
      export interface Paint { color: string }
    `,
    'view.ts': `
      import * as theme from './theme.ts'
      import { Channel, THEME, handler } from './theme.ts'
      import type { Paint } from './theme.ts'
      export const registry = { handler, accent: THEME.accent, channel: Channel.App }
      export function paint(input: Paint): typeof THEME { return theme.THEME }
    `,
  })

  expect(graph.outgoingEdges('view.registry', ['references']).map(edge => edge.targetId)).toEqual(['theme.handler', 'theme.Palette.accent', 'theme.THEME', 'theme.Channel.App', 'theme.Channel'])
  expect(graph.outgoingEdges('view.paint', ['references']).map(edge => edge.targetId)).toEqual(['theme.Paint', 'theme.THEME'])
  expect(tsCodeEdgesOfKind(graph, 'declares')).toEqual([])
  expect(tsCodeEdgesOfKind(graph, 'instantiates')).toEqual(['theme.THEME -> theme.Palette'])
})

test('buildTsCodeGraph records a declaring call and a decorator as declares, a base outside the roots as external', () => {
  const graph = graphOf({
    'declare.ts': `
      import { Service } from 'cordis'
      import { sealed } from './marks.ts'
      import { define } from './marks.ts'
      @sealed
      export class Plugin extends Service implements Marked {}
      export interface Marked {}
      export const declared = define({ uses: Plugin })
    `,
    'marks.ts': 'export function sealed(target: unknown) { return target }\nexport function define(spec: object) { return spec }\n',
  })

  expect(tsCodeEdgesOfKind(graph, 'declares')).toEqual(['declare.Plugin -> marks.sealed', 'declare.declared -> marks.define'])
  expect(tsCodeEdgesOfKind(graph, 'extends')).toEqual(['declare.Plugin -> declare.Marked'])
  expect(tsCodeEdgesOfKind(graph, 'references')).toEqual(['declare.declared -> declare.Plugin'])
  expect(graph.unresolvedReferences.filter(reference => reference.kind === 'extends')).toEqual([
    { sourceId: 'declare.Plugin', name: 'Service', kind: 'extends', line: 6, isExternal: true, importTarget: 'cordis#Service' },
  ])
})
