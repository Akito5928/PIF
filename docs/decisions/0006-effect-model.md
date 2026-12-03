# ADR 0006: How the four effects are defined and kept subordinate to the timeline

Status: accepted
**Context.** The specification names Flip, Fade, Slide and Page Flip but only requires that they stay in the Viewer, never lengthen a frame, and degrade gracefully.

**Decision.** Two stacked canvases (outgoing on top). *Flip* = notepad page hinged at the top edge; *Page Flip* = book page hinged at the left edge with a travelling shadow, so the two read differently. *Fade* fades only the outgoing layer so no background flashes through; *Slide* pushes both layers and is clipped. Effective length = `min(chosen, appearing frame's duration)`. Progress is derived from the absolute timeline position, so effects never add delay. Missing bitmap → no effect for that change. Stage under 240 px → 3D effects become a cross fade.

**Consequences.** Manual stepping while paused plays a one-shot effect that is not tied to the timeline. Effect shapes are a design choice and can be tuned in `viewer/effects.ts` without touching timing.
