# ADR 0003: Stepwise conversion API

Status: accepted
**Context.** WASM cannot be interrupted; a single `convert()` call would block the worker until finished, so Cancel could only work by terminating the worker.

**Decision.** `Conversion::begin / step / finish`. The worker handles one frame per `step()` and yields to its event loop between frames; the one-shot `convert_gif` is a thin loop over the same API for tests.

**Consequences.** Cancel latency is one frame. If a single frame takes longer than 1.5 s to finish, the client terminates the worker (spec 16.2 last resort). Progress per frame is free.
