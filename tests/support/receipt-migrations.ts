/** Every migration of `operation_receipts`, in order, for tests that build the table themselves. */
export const RECEIPT_MIGRATIONS = [
  '0000000180-create-operation_receipts-table.sql',
  '0000000214-alter-operation_receipts-columns.sql',
  '0000000215-index-operation-receipt-owners.sql',
  '0000000223-create-operation_receipts_expires_at_index-index-in-operation_receipts.sql',
] as const
