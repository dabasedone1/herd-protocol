# HERD unsigned devnet checks

Use Node 24 in planner/rehearsal. Run npm ci --ignore-scripts first. The scripts use the fixed test treasury and mint, no keypair and no submissions. Run sequentially to limit public RPC throttling.

- node preview.mjs 5 simulates a DAMM v2 exact-output buy, 10 test tokens per destination and three test rewards. It tries shorter prefixes to fit the packet and budget. The fee income, eligible purchases, availability of inventory and 1% quote tolerance are test inputs. This does not verify real fee collection or define production slippage.
- node preview.mjs 3 2400000 limits acquisition to 2,400,000 lamports. Try 2 1000000 for inventory-only or 2 500000 for no affordable destination. Results depend on the live rent and pool quotes.
- node --test delivery-windows.check.mjs checks serialization and coverage of 5,000 synthetic destinations. This is a sizing check only.
- node ten-wallets.mjs simulates one full inventory-funded packet with new accounts. It checks balances and fees. No buy or reward instructions belong in these subsequent packets.

Each simulation is independent. Never replay the combined preview to resume deliveries. Production still needs persistent per-packet reservations, confirmation and recovery, fee refresh with final priority settings, and an independently reviewed signing path. The preview does not persist any recipient state.
