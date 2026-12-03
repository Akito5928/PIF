# ADR 0008: Reduced motion and automatic fallback

Status: accepted
**Decision.** `prefers-reduced-motion: reduce` starts in Instant with the specified notice; an explicit click on Flipbook overrides it. Ten consecutive effect frames slower than 50 ms switch to Instant for the session. Heuristic thresholds are initial values.
