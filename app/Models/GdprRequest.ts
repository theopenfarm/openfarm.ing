// The framework's ledger of data-subject requests. `eraseSubject` writes one
// row per erasure, inside the erasure's own transaction, so account deletion
// on /account is recorded exactly when it happened. An app with its own
// app/Models only gets the framework models it re-exports.
export { default } from '@stacksjs/defaults/app/Models/GdprRequest'
