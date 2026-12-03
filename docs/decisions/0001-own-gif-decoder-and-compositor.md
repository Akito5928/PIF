# ADR 0001: Own GIF decoder and compositor instead of `gif` + `gif-dispose`

Status: accepted
**Context.** The specification lists `gif` and `gif-dispose` as first candidates and says library use proves nothing about correctness. The authoring environment had no Rust toolchain and no network, so neither crate's API (which changed across versions) could be checked, and a compile error would only surface in CI.

**Decision.** Write the block scanner, LZW decoder, de-interlacing and compositor in `gif_decoder.rs` / `compositor.rs` (about 500 lines). The semantics of spec section 7 (disposal, transparency, clipping, truncation detection, loop extension) are then explicit code rather than library behaviour.

**Consequences.** + No dependency whose API had to be guessed; + malformed input handling is under our control; + the algorithm was cross-checked by a Python mirror (LZW round trip over every fixture frame) and by an independent reference compositor. - More code to maintain; a rare GIF quirk might differ from a mature library. The `gif` crate can be adopted later behind the same `decode_frame_indices` boundary if wanted.
