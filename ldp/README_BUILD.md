# Build

Component instructions are in [README.md](README.md), Build section. ML-KEM-768 and ML-DSA-65 details are in [pq/README.md](pq/README.md).

From this folder: `build_ldp1.bat`.

Or, from a Visual Studio x64 prompt:

```bat
cmake -G "NMake Makefiles" -S tests -B build
cmake --build build --target ldp1 ldp1_tests
build\ldp1_tests.exe
```

`build_windows.bat`, `build_linux.sh`, and `build_macos.sh` configure the `CMakeLists.txt` of the previous draft. That target is named `ldp` and is not LDP-1.
