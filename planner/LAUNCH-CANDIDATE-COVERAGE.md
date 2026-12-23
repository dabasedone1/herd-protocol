# Versioned launch guard for candidate coverage

The existing strict paired candidate funding and delivery review optionally
accepts a `launchBudgetProgressStore` descriptor:

- `directory`: dedicated private launch-budget progress directory;
- `proposal`: the pinned hypothetical launch scenario;
- `expectedScenarioDigest`: separately retained scenario pin;
- `expectedCurrentDigest`: separately retained current progress witness pin.

It requires the existing independent reservation/exclusion checkpoint and
strict signed-message journals. The guard reads the exact same pair as the
candidate funding review, checks it again before returning, and cannot
increase the existing historical or reserved accounting ceiling.

The launch comparison protects unpaid reward principal, liquidity and
retained delivery/inventory ceilings, and blocks coverage on prior budget
or inventory shortfalls, unlinked delivery, or separately unverified reward
network-fee funding. Existing retained acquisition campaigns stay blocked.
The result remains a count-only conservative comparison, not a claim of
funded or eligible recipients. A zero ceiling is returned before recipient
RPC screening. The historical path is unchanged when the optional guard
is absent.

This does not change live fee allocation, release a prior reservation,
authenticate RPC history, authorize retry or create a transaction. Private
scenario inputs, candidate lists, and receipt evidence must remain private.
