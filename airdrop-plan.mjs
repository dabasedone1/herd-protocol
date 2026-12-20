// Devnet preview only. Supply confirmed, unreserved balances and pending recipients.
// The wallet holds the 1.2% allocation. Deposits alone never trigger a purchase.
export const MAX_RECIPIENTS = 5000;
export function planAirdrop(input) {
  if ('estimateReserve' in input || 'quoteExactOut' in input)
    return resize(input);
  return fixedPlan(input);
}

function fixedPlan({pending, decimals, availableRaw, walletLamports,
  deliveryAndFeeReserve, exactOutQuote}) {
  const amount = n => typeof n === 'bigint' && n >= 0n && n < (1n << 64n);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18 ||
      ![availableRaw, walletLamports, deliveryAndFeeReserve].every(amount) ||
      !Array.isArray(pending) || new Set(pending).size !== pending.length)
    throw Error('Invalid batch or balances');
  for (const key of pending)
    if (typeof key !== 'string' || !key.trim() || key.trim() !== key)
      throw Error('Invalid recipient');
  const perWalletRaw = 10n * 10n ** BigInt(decimals);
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

// Use a single balance snapshot and monotone upper bounds for each queue prefix.
// estimateReserve covers account creation, delivery, priority and swap fees.
// quoteExactOut returns {outRaw, maxInLamports}, including slippage.
// Never interpolate quotes or treat missing cost data as free delivery.
async function resize({pending, decimals, availableRaw, walletLamports,
  estimateReserve, quoteExactOut, deliveryAndFeeReserve, exactOutQuote}) {
  if (typeof estimateReserve !== 'function' || deliveryAndFeeReserve !== undefined ||
      exactOutQuote !== undefined) throw Error('Require fresh prefix estimates');
  const balances = {decimals, availableRaw, walletLamports};
  const empty = fixedPlan({...balances, pending: [], deliveryAndFeeReserve: 0n});
  if (!Array.isArray(pending)) throw Error('Invalid pending queue');
  const queue = pending.slice();
  const limit = Math.min(queue.length, MAX_RECIPIENTS);
  const full = fixedPlan({...balances, pending: queue, deliveryAndFeeReserve: 0n});
  let best = {...empty, status: limit ? 'wait-for-sol' : 'idle',
    deferredCount: queue.length, deliveryAndFeeReserve: 0n,
    remainingLamports: walletLamports};
  let low = 1, high = limit;
  while (low <= high) {
    const count = high === limit ? limit : Math.floor((low + high) / 2);
    const recipients = Object.freeze(full.recipients.slice(0, count));
    const deficit = BigInt(count) * full.perWalletRaw - availableRaw;
    const reserve = await estimateReserve(recipients, deficit > 0n);
    if (typeof reserve !== 'bigint' || reserve <= 0n || reserve >= (1n << 64n))
      throw Error('Invalid delivery reserve');
    if (reserve > walletLamports || (reserve === walletLamports && deficit > 0n)) {
      high = count - 1;
      continue;
    }
    const quote = deficit > 0n ? await quoteExactOut(deficit) : undefined;
    if (deficit > 0n && !quote) throw Error('Missing exact-output quote');
    const batch = fixedPlan({...balances, pending: recipients,
      deliveryAndFeeReserve: reserve, exactOutQuote: quote});
    if (batch.status === 'wait-for-sol') {
      high = count - 1;
      continue;
    }
    best = {...batch, deferredCount: queue.length - count,
      deliveryAndFeeReserve: reserve,
      remainingLamports: walletLamports - reserve - batch.maxSwapLamports};
    low = count + 1;
  }
  return best;
}
