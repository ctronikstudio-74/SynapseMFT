# ML-KEM-768 and ML-DSA-65

The LDP-1 `HybridPq1` profile uses two libraries from the PQ Code Package:

| Algorithm | Standard | Library | Commit |
| --- | --- | --- | --- |
| ML-KEM-768 | FIPS 203 | [mlkem-native](https://github.com/pq-code-package/mlkem-native) | `3979073e2137f59640560673de88c9949a2105ef` |
| ML-DSA-65 | FIPS 204 | [mldsa-native](https://github.com/pq-code-package/mldsa-native) | `6797c557aabb3574915f2d6bfbb7b973ae988525` |

In the SynapseMFT repository the copies used by the build live in `vendor/`: `mlkem/`, `mldsa/`, and `libsodium/`. The commits above are the origin commits. A separate clone is not required.

The code implements the algorithms of the two FIPS documents. It is not a CMVP certified module and must not be presented as “FIPS 140 validated”. Randomness is libsodium `randombytes_buf`.

The Kyber768 reference code is no longer linked: a Kyber ciphertext is not an ML-KEM ciphertext.

## Test build

`ldp1_tests` builds with the copies in `vendor/`: libsodium 1.0.20 as a DLL (without `SODIUM_STATIC`), ML-KEM-768, and ML-DSA-65 at the commits above. The verified build uses NMake, from an x64 prompt already initialized with `vcvars64.bat`:

```bat
cmake -G "NMake Makefiles" -S tests -B build
cmake --build build --target ldp1 ldp1_tests
build\ldp1_tests.exe
```

The commands start from the `ldp` folder. The `ldp1` target is the static protocol library. `ldp1_tests` is the session test.

The executable prints `ldp1 hybrid pq transfer passed` and `ldp1 session tests passed`. The test transport is an in-memory queue, not UDP.
