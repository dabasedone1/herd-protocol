// Mainnet execution remains closed until the independent release review is
// complete. No env flag, CLI switch or file-key fallback can override this.
// The owner must review a separate explicit change after the real policy,
// exact launch scope, receipt admission and settlement are independently verified.
export function assertMainnetLiveClosed(settings,live){
 if(live&&(settings?.cluster==='mainnet'||settings?.mainnet===true))throw Error('Mainnet signing is disabled pending independent production release review');
}
