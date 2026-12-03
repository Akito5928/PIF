# ADR 0005: Loop count mapping and the no-extension case

Status: accepted
**Decision.** No NETSCAPE extension → plays once (`finite`, 1). Count 0 → `infinite`. Count n → `finite` with n + 1 plays, because n counts repeats after the first play. `loopTotalPlays` therefore always counts the first play and is never 0.

**Consequences.** Matches browsers; covered by Rust tests (`timing::tests`, fixtures `infinite-loop`, `finite-loop`, `single-frame`) and by the Viewer's `resolvePlays` tests.
