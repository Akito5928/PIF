# ADR 0004: Transparent canvas; background disposal clears to transparent

Status: accepted
**Context.** GIF has a background colour index and three disposal behaviours; browsers ignore the background colour and use transparency.

**Decision.** Start fully transparent; *restore to background* clears to transparent; *restore to previous* restores the pre-frame canvas; the transparent colour index leaves pixels untouched. The user may flatten onto White / Black / Custom at conversion time.

**Consequences.** The PDF page looks like what the GIF looks like in a browser. Flattening is a setting, not an automatic fallback, because transparency (PNG + `/SMask`) has no technical obstacle in PDF 1.4.
