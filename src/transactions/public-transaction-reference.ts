/**
 * Stable five-character reference for customer-facing transaction screens.
 *
 * The database id and provider reference remain the authoritative identifiers.
 * This value is intentionally presentation-only and must not be used for
 * reconciliation, webhook lookup, or support-ticket attachment.
 */
export function publicTransactionReference(transactionId: string): string {
  let hash = 0;
  for (const character of transactionId) {
    hash = (hash * 31 + character.charCodeAt(0)) | 0;
  }
  const suffix = Math.abs(hash).toString(36).toUpperCase().padStart(3, "0").slice(-3);
  return `TF${suffix}`;
}
