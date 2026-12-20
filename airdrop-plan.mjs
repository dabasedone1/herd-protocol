// Devnet preview only. Supply confirmed, unreserved balances and pending recipients.
// The wallet holds the 1.2% allocation. Deposits alone never trigger a purchase.
export const MAX_RECIPIENTS = 15000;
export function planAirdrop({pending, decimals, availableRaw, walletLamports,
  deliveryAndFeeReserve, exactOutQuote}) {
  const amount = n => typeof n === 'bigint' && n >= 0n && n < (1n << 64n);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 ||
      ![availableRaw, walletLamports, deliveryAndFeeReserve].every(amount) ||
      !Array.isArray(pending) || new Set(pending).size !== pending.length)
    throw Error('Invalid batch or balances');
  for (const key of pending)
    if (typeof key !== 'string' || !key.trim() || key.trim() !== key)
      throw Error('Invalid recipient');
  const perWalletRaw = 20n * 10n ** BigInt(decimals);
  // Bind delivery reserves and quotes to this same prefix. Leave the queue intact.
  const recipients = pending.slice(0, MAX_RECIPIENTS);
  const required = BigInt(recipients.length) * perWalletRaw;
  if (!amount(required)) throw Error('Batch overflow');
  const deficit = required > availableRaw ? required - availableRaw : 0n;
  const result = (status, maxSwapLamports = 0n) => ({
    status, recipients, deferredCount: pending.length - recipients.length, perWalletRaw, deficit, maxSwapLamports, transactionsSent: 0
  });
  if (!required) return result('idle');
  if (deliveryAndFeeReserve > walletLamports) return result('wait-for-sol');
  if (!deficit) return result('inventory-ready');
  if (!exactOutQuote) return result('quote-needed');
  const {outRaw, maxInLamports} = exactOutQuote;
  if (outRaw !== deficit || !amount(maxInLamports) || !maxInLamports)
    throw Error('Invalid exact-output quote');
  if (maxInLamports + deliveryAndFeeReserve > walletLamports)
    return result('wait-for-sol');
  return result('preview-exact-output', maxInLamports);
}
