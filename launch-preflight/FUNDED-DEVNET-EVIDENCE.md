# Funded devnet rehearsal (2026-12-21 Bali time)

Devnet genesis: `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. Isolated local test keys, never the production Turnkey account. Initial confirmed funding 2.5 devnet SOL. Test curve scaled to 0.3 SOL starting and 1 SOL migration market caps, not production parameters. 1 billion supply, 6 decimals, 330 bps quote-only static fee, 20% protocol cut, 100% permanent partner liquidity, no creator position.

Test mint: `FqKuZp7WXnA4MoiTmF49khhZAkXzMg33J3W3T8qmQD3B`
DBC pool: `C2exoQFkJqCkRd2S8KkBkvew73SCjdMt8u8FCNpV3Zbd`
DAMM v2 pool: `FBZfUtiphUc31xb38Q6C7VLzsW9azus6wGz2MRJAYe2i`
Position NFT: `H2DmbupJNPgm2FqQxpxvLPAyQtBhSX36nyarcP5vFuky`

Each transaction simulated before submission and read back as finalized, with no error. All signatures only public devnet evidence.

| Stage | Signature |
|---|---|
| Config | 37qNu8z6FChvzqNw2X3EabSxYbBSdci9Kuy66mBbsRUeFYAuzJeGnaUABi8hBo6KYjmnrdV93rbfRzxjguAauess |
| Pool | UXLPkcJy78bAuxDuQs6v6wztWYHAF2Tg3uqKCxzR7CWg42TBpnDppsWTCa4t8hDSNuL8D7kdvcJPFtAoxwpCJ7R |
| Buyer funding | 2N1PyPBku4fbFcKrueR6ikCUz8CgG4C9ECJ5hjuVW7u7qaDP5xq4qwdTNQ3a2YJxPXyk3tpKmVEnwVK7hUDdmwvG |
| Buyer swap | DE4djQQqiEJxKSGi7uMD6c3D1mRKBWYbe9PAn4eQRF9QMGPn8RS2SU7nbNgtpJ1vrNztFb9pAS3HUnURhxK83ct |
| DBC claim ATAs | 5Hz7UngtSbPMabR76QyizHDHhA9hPESLLiXvpKK2BVVyyqb4JiQne5w49wdVc1o8vBf9HWfsnuZjQe91oz2FdVMh |
| DBC claim | 2EniyC99GFje6avHTYkQbUYWM4nhCSCNqav5deSaLES9iraptTGa8bUDA3WDwr7XiX1BTbnzB3ixoRhAXLXGEkRJ |
| DBC unwrap | Y94Li2siGnByfDyEPRne4jPdfqwJRWM2CXS3kdrSojX649LBXQfT9DQZc8YFpYPw7DekjRCtCUoCBUzFmBw6ndj |
| Buyback | 4EZ8s3LekoNmoB2ZgMrJfqMw4oXUnTAMHtnsMwBiS9cgVFP5yApbdbtjLPwzgA8UhiZpYSZofmQjGPf7Vwz3KUrS |
| Airdrop | 3o1gsqqFUko2S3xQGxjAPs3cAEKUFAcLco4zkRaLJ9FxxFrB7QX3kb1hyjgfHrDuAgszM8yyosn4db6AgSqpefKb |
| Curve fill | 3tFjK8fnEHhS4Uh6DtLx9FvSt3nx3kWetEEoAvB4B2hBfWP8uRpCS3BL7NSqTdVyQ4meVKNZqg2fGsrKKbRKNwC8 |
| Migration | PBn6BAvnMmT1WQxCPWvt15qrhetx19dyrDNpAd9UxNtgEMKb6DesprSvm6wtuCMpQfLq7Y5QqSKPgzUKLjREYU1 |
| DAMM swap | 4E7ninbwc11R5Pb8NmtFrTtjG31hmJcYM2VZ4fnopFEg8QWEY6ntMo6uZWfFeWXjDwC3mA3Z4dGcShyEYFozN26j |
| DAMM WSOL ATA | 4Sb4qZcXJLVWdJeLAMxXMMWhDTB558jYfnzLeGfAyM4dtM7TUgfxASF2VpRWWhC4yL3yvFsxKqzY8EAfMASyjxZZ |
| DAMM claim | 4gEsjt51JiK3MpPsfdBcGP3dK1aRdzhRgLcKyU9MeH4W2M2EZEBCBUJ5yiJZCXNFkQwCA9U5hwZikWwa6nbMrRyE |
| DAMM unwrap | 3yM2bVRe5ut2ZykpiH9rBhxmBEtw3neGnU1XeoEjRd2CBCRCHvdn8ppgxwUkXj6kCtpLkdYxRhWPYgQ5qLr5E4TC |

DBC fee 6,600,000 lamports; exact receipt parser passed. Split 3,000,000 + 3,600,000 lamports. Buyback and recipient ATA/transfer consumed 2,980,000 lamports, delivered 10 tokens. DAMM migration readback: fee numerator 33,000,000, protocol 20%, quote-only fee mode 1; permanent locked liquidity equals total liquidity, all in partner position owned by isolated test funder, no unlocked or vested liquidity; second zero-creator position not present. DAMM fee 527,999 lamports; common strict receipt reconciliation passed; split 239,999 + 288,000. DAMM claim has no on-chain amount cap. Final test funder balance 2,062,807,268 lamports.

Outstanding: full hosted Turnkey signing for allowed DBC/DAMM/swap/SPL routes, durable receipt-to-budget settlement integration, verified holder eligibility and production launch simulation and review. Local test does not establish production signing or operational readiness. No production variables or real funds touched. Keep mainnet transaction execution disabled. Never embed test private keys; no signing keys in this evidence.


## Final funded reward result

Reward signature: `3xBnJt4MfgZHawKUjmGfgCx3Qk94DyQHzTf8QtFPQLmvsxz76WYhDLJnw5aUxCtcNrSeaF3XAK87RnGzyn78VXzL`, finalized slot 535250052. The independent receipt review verifies 910 seconds of holding age, unchanged purchased token inventory of 515211175470349 atomic units, sole buyer ATA history entry, exact 3,600,000 lamport payout, and separate 5,000 lamport fee. The same isolated payout command was rerun; the existing signature was reconciled and no duplicate transfer was broadcast. Final isolated test funder balance 2,059,202,268 lamports. Total 16 finalized transactions, all devnet. 

Added observed-receipt regression coverage for DBC legacy exact-input buys, DAMM buy, buyback-plus-airdrop with exact budget/inventory, and owner/age/amount reward reconciliation. These are read-only preflight modules, not the Railway production worker or signing policy. The production policy remains limited to the previous fixed test transfer; mainnet is not ready and real transactions remain disabled.
