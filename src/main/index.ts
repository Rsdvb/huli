// Electron's entry (boot.ts) loads this built file via require('./app.js') in the same tick after
// enabling the V8 compile cache. Keeping the main logic in ./app preserves Kite's file layout while
// still running top-level pre-ready setup (such as registerSchemesAsPrivileged) synchronously.
import './app'
