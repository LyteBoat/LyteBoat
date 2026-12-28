/**
 * The ontology registry: declared values collected into assets with ids. An
 * asset's id is `domain.name`, the name its module exports it under. One
 * compilation builds one registry; there is no global instance.
 * @module @lyteboat/ontology/ontology-registry
 */

import type { OntologyAssetKind } from '@lyteboat/contracts/ontology'
import { ontologyDeclarationOf } from './ontology-declarations.ts'
import type { OntologyDeclaration, OntologyLink, OntologyObjectType } from './ontology-declarations.ts'

/** One registered asset. `declared` is the value the declaring function returned. */
export interface OntologyAsset {
  readonly assetId: string
  readonly domain: string
  readonly name: string
  readonly kind: OntologyAssetKind
  readonly label: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly declared: object
  readonly declaration: OntologyDeclaration
  /** The module that exports it, as the compiler names modules. */
  readonly module: string
}

/** Two declarations that claim one id. A check reports it; the registry does not throw. */
export interface OntologyDuplicateAsset {
  readonly assetId: string
  readonly firstModule: string
  readonly secondModule: string
}

function labelsOf(declaration: OntologyDeclaration): Pick<OntologyAsset, 'label' | 'aliases' | 'description'> {
  switch (declaration.kind) {
    case 'business_dictionary':
      return { label: declaration.entry.label, aliases: declaration.entry.aliases, description: '' }
    case 'provider':
    case 'gateway':
      return { label: declaration.label, aliases: [], description: declaration.description }
    case 'object':
    case 'rule':
    case 'calculation':
    case 'action':
      return { label: declaration.label, aliases: declaration.aliases, description: declaration.description }
  }
}

/** The registry of one compilation. */
export class OntologyRegistry {
  private readonly assetsById = new Map<string, OntologyAsset>()
  private readonly assetIdsByDeclared = new Map<object, string>()
  readonly duplicates: OntologyDuplicateAsset[] = []

  /**
   * Register the declarations one module exports. A value an earlier module
   * already registered keeps its first id.
   * @param domain - the domain the module belongs to.
   * @param moduleName - the module's name, for reports.
   * @param moduleExports - the module's namespace: export name to value.
   */
  registerModule(domain: string, moduleName: string, moduleExports: Readonly<Record<string, unknown>>): void {
    for (const [exportName, exported] of Object.entries(moduleExports)) {
      const declaration = ontologyDeclarationOf(exported)
      // ontologyDeclarationOf returned a declaration, so the export is an object or a function.
      if (declaration !== undefined) this.add(domain, exportName, exported as object, declaration, moduleName)
    }
  }

  private add(domain: string, name: string, declared: object, declaration: OntologyDeclaration, moduleName: string): void {
    if (this.assetIdsByDeclared.has(declared)) return
    const assetId = `${domain}.${name}`
    const existing = this.assetsById.get(assetId)
    if (existing !== undefined) {
      this.duplicates.push({ assetId, firstModule: existing.module, secondModule: moduleName })
      return
    }
    this.assetsById.set(assetId, { assetId, domain, name, kind: declaration.kind, ...labelsOf(declaration), declared, declaration, module: moduleName })
    this.assetIdsByDeclared.set(declared, assetId)
  }

  /** @returns the asset of an id, or `undefined`. */
  asset(assetId: string): OntologyAsset | undefined {
    return this.assetsById.get(assetId)
  }

  /**
   * Find an asset by the declared value itself: how `on`, `requires`, and a fact become ids.
   * @param declared - a value a declaring function returned.
   * @returns its asset, or `undefined` when it was not registered.
   */
  assetOf(declared: object): OntologyAsset | undefined {
    const assetId = this.assetIdsByDeclared.get(declared)
    return assetId === undefined ? undefined : this.assetsById.get(assetId)
  }

  /** @returns the assets in registration order, of one kind and one domain when given. */
  assets(kind?: OntologyAssetKind, domain?: string): OntologyAsset[] {
    return [...this.assetsById.values()].filter(asset => (kind === undefined || asset.kind === kind) && (domain === undefined || asset.domain === domain))
  }

  /** @returns the guard rules on an object type, in registration order. */
  guardRulesOn(objectType: OntologyAsset): OntologyAsset[] {
    return [...this.assetsById.values()].filter(asset => asset.declaration.kind === 'rule' && asset.declaration.guard && asset.declaration.on === objectType.declared)
  }

  /** @returns the object type a domain exports under a name: what a link's string target means. */
  objectTypeNamed(domain: string, name: string): OntologyAsset | undefined {
    const asset = this.assetsById.get(`${domain}.${name}`)
    return asset !== undefined && asset.kind === 'object' ? asset : undefined
  }

  /** @returns the object type a link points at, or `undefined` when it is not registered. */
  linkTarget(owner: OntologyAsset, linkName: string): OntologyAsset | undefined {
    if (owner.declaration.kind !== 'object') return undefined
    const link = owner.declaration.links[linkName]
    if (link === undefined) return undefined
    return typeof link.target === 'string' ? this.objectTypeNamed(owner.domain, link.target) : this.assetOf(link.target())
  }

  /** @returns the object type that declares a link, with the link's id (`objectId.linkName`), or `undefined`. */
  linkOwner(link: OntologyLink): { owner: OntologyAsset; linkId: string } | undefined {
    for (const owner of this.assets('object')) {
      if (owner.declaration.kind === 'object' && owner.declaration.links[link.name] === link) return { owner, linkId: `${owner.assetId}.${link.name}` }
    }
    return undefined
  }

  /** @returns the asset of an object type handle, or `undefined`. */
  objectTypeOf(objectType: OntologyObjectType): OntologyAsset | undefined {
    const asset = this.assetOf(objectType)
    return asset !== undefined && asset.kind === 'object' ? asset : undefined
  }
}
