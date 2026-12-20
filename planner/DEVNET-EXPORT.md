# Export fixed devnet receipts (read only)
From the development branch, with Node 20+ and internet access:
```sh
node planner/export-known-devnet-receipts.mjs > herd-devnet-receipts.json
```
The default is Solana's public devnet RPC; if it lacks historical receipts or rate-limits, run with a private devnet RPC URL in your local environment as HERD_DEVNET_RPC_URL (never commit it or share it).
No keypair, wallet signature, payment, or configuration change is needed. This exports 25 known public finalized receipts (15 original campaign, 1 funding, 9 signer). It checks the genesis and exact signature, block time, slot and finalized success. It retains raw JSON strings to avoid silently losing precision. No partial bundle is printed on failure. This does not prove completeness of account history, decode programs, or authorize ongoing execution. The tests are fixtures, not actual RPC evidence.
