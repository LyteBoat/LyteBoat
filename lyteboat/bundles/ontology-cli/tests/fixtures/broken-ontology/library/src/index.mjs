/** A domain whose root module fails to import: the checks report it as E000. */
const CLOSED = true

if (CLOSED) throw new Error('the library is closed')

export default undefined
