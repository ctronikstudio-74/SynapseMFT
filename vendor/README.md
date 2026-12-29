# Cryptographic libraries of the project

Copies used by `Ldp1Session`, the SDK, and `HybridIdentity`. They are not a CMVP module.

| Folder | Origin | Role |
| --- | --- | --- |
| `mlkem/` | pq-code-package mlkem-native `3979073e2137f59640560673de88c9949a2105ef` | ML-KEM-768, FIPS 203. This is the compilation tree, without tests and without Nix |
| `mldsa/` | pq-code-package mldsa-native `6797c557aabb3574915f2d6bfbb7b973ae988525` | ML-DSA-65, FIPS 204. Same cut |
| `libsodium/` | libsodium 1.0.20, MSVC x64 Release binary already used by the project | X25519, HKDF-SHA256, XChaCha20-Poly1305. ISC license |

`SynapseCrypto.cmake` is the single entry point read by `ldp`, `ldp-sdk`, and `ldp-cpp`. If this copy is missing, the script still looks for a `third_party/` checkout. `kyber` was not copied: no target links it.

ML-KEM and ML-DSA randomness goes through libsodium, via `ldp/pq/ldp_mlkem_config.h` and `ldp/pq/ldp_mldsa_config.h`.
