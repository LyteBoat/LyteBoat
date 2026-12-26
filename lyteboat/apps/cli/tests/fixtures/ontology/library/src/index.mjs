/**
 * A made-up lending library: the smallest domain the ontology commands read.
 * An .mjs file, so the compiler imports it as it is and the tests need no build.
 */
import { ontologyDomain } from '@lyteboat/ontology'

export default ontologyDomain({ label: '图书馆', description: '虚构图书馆的借阅领域：一本书能不能续借。' })
