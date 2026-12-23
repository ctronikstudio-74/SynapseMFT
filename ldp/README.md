# LDP — Synapse Delivery Protocol

LDP is a secure file-transfer protocol. This folder is the protocol and the session engine. Gateway, virtual desktops, and the Synapse governance suite are separate commercial products.


## What's Here 
The supported protocol is called **LDP-1**. The code files are `LDP1Session.h`, `LDP1Session.cpp`, and the folder `pq/`. The static library is called `ldp1`. 

There are two profiles: 
| Profile | Key Exchange | Identity | Data |
| --- | --- | --- | --- |
| `Classic` | X25519 | no signature | XChaCha20-Poly1305 |
| `HybridPq1` | X25519 and ML-KEM-768 | ML-DSA-65, keys fixed before handshake | XChaCha20-Poly1305 

POST QUANTUM 
ML-KEM-768 follows FIPS 203, ML-DSA-65 follows FIPS 204, via `mlkem-native` and `mldsa-native` at commits in `pq/README.md`. These are the algorithms of those standards. This build is not a CMVP certified module and is not “FIPS 140 validated.” 

On the wire, each datagram starts with 8 bytes: magic `LDP1`, version 1.0, flags (bit 0 = hybrid profile), type. Then a 24-byte nonce, plaintext fields, ciphertext. Integers are in network byte order. There is only one authenticator, that of the AEAD. HKDF uses SHA-256, labels `ldp1-client-tx` and `ldp1-server-tx`.


| Type | Name | Role |
| --- | --- | --- |
| 1 | ClientHello | X25519 key; in the hybrid profile also the ML-KEM encapsulation key |
| 2 | ServerHello | X25519 key; in the hybrid profile ML-KEM ciphertext and server signature |
| 3 | Data | file chunk, window 8 |
| 4 | Ack | cumulative base and 64-bit bitmap |
| 5 | Rekey | new 32-byte key, encrypted with the previous key, activated at an agreed sequence |
| 6 | Close | SHA-256 hash of the file, in clear text and inside the AEAD |
| 7 | ClientAuth | hybrid profile only: client signature on the entire ServerHello |
| 8 | RekeyAck | the sender uses the new key only after this message |

In the hybrid profile, public keys do not travel during the handshake. They are set with `set_identity` before `handshake`: local node secret key, peer public key already known. The signing contexts are `ldp1-server-hello`, `ldp1-client-auth` and `ldp1-close`. The session starts after verifying both signatures. The transcript hash is the SHA-256 of ClientHello, ServerHello, and ClientAuth. The hybrid Close signs `file hash || transcript hash`.

The transport is an interface. Whoever adopts the component implements `Ldp1Transport::send` and `recv`. `Ldp1UdpTransport` is the UDP socket used by the MFT server, the CLI and the DMZ gateway. The in-memory test still drops some Data datagrams to exercise retransmission and rekeying.

## How to use it

```cpp
class UdpTransport : public Ldp1Transport {
public:
    void send(std::vector<uint8_t> datagram) override;
    bool recv(std::vector<uint8_t>& datagram, int timeout_ms) override;
};

UdpTransport transport;
Ldp1Session session(Ldp1Session::Role::Client, Ldp1Session::Profile::HybridPq1, transport);
session.set_identity(local_mldsa_sk, peer_mldsa_pk);
session.handshake();
session.send_all(file_bytes, 16 * 1024, 1000);
```

The server side uses `Role::Server`, its own secret key, and the client's public key, then `receive_all`. `rekey_every` is the number of chunks after which the sender proposes a new key. The value `0` means no rekeying.

A complete example of two sessions, loss, and identity is `tests/test_ldp1.cpp`.

## Build

Dependencies, in the `vendor/` folder of the repository:

- libsodium 1.0.20, MSVC x64 DLL (do not define `SODIUM_STATIC`)
- `mlkem-native` commit `3979073e2137f59640560673de88c9949a2105ef`
- `mldsa-native` commit `6797c557aabb3574915f2d6bfbb7b973ae988525`

Details in `pq/README.md`. CMake read from `vendor/SynapseCrypto.cmake`.

On Windows, from this folder:

```bat
build_ldp1.bat
```

The script finds Visual Studio with `vswhere`, initializes the x64 prompt, and compiles with NMake. Alternatively, from a prompt already initialized with `vcvars64.bat`:

```bat
cmake -G "NMake Makefiles" -S tests -B build
cmake --build build --target ldp1 ldp1_tests
build\ldp1_tests.exe
```

`ldp1` is the static library to link. Run `ldp1_tests.exe` beside `libsodium.dll`, which the build copies next to the target. The result is `ldp1 hybrid pq transfer passed` and `ldp1 session tests passed`.

`build_windows.bat`, `build_linux.sh`, and `build_macos.sh` compile the previous draft (`CMakeLists.txt` at the root, target `ldp`). That draft is not the protocol to use.

The ten-minute test and the public benchmark are in the `ldp-sdk` project, next to this folder.

## Layout

| Path | Role |
| --- | --- |
| `LDP1Session.h`, `LDP1Session.cpp` | LDP-1 session |
| `pq/` | ML-KEM-768, ML-DSA-65, library commits |
| `tests/test_ldp1.cpp` | handshake, loss, rekey, identity, altered signature |
| `tests/test_packet_and_congestion.cpp` | serialization and congestion of the previous draft |
| `CMakeLists.txt` and other `.cpp` files in root | previous draft of the transmitter |
| `ldp_api.h`, `ldp_core.i`, `main.cpp`, `test_ldp.cpp` | API and program sketch, not connected to LDP-1 |

The previous draft remains in the tree as work history. It has a different packet format, should not be mixed with LDP-1, and is not the public interface of the component.

## Open source and paid parts

This repository, once published, is the `ldp1` protocol and library. The SDK in `ldp-sdk` is the same free scope.
Three tools are not open in this code but are bought under license, tools designed to manage secure file transfer. The agentic gateway will also handle monitoring and legal logging, along with tools that measure performance and operational indices, and various tools and systems linked to these two open cores...

We are proud and want to make sure that the cores of the two software remain open source, both the agentic gateway and the file transfer, precisely because of their critical nature and the mission-critical, real-time security and reliability requirements in terms of performance (actual REAL TIME, documented and measurable, not LIKE REAL TIME as with higher-level languages like Python, Java, or Typescript, which are interpreted and therefore impossible to predict in terms of exact execution times as well as sufficient or satisfactory performance...)

| Tool | What it does | |
| --- | --- | --- |
| SynapseMFT Governance Suite | control plan: approval, audit, policy on nodes.
| Virtual Desktop | visual console for an operator to manage nodes and a network of MFT nodes
| Synapse Event Bus | encrypted bus for transfer and governance events.

Orders start from the C-Tronik portal, product page like: SynapseMFT.
The product site will describe the three items and link to an order on CTronik. Gateway Protocols or Core and their SDKs will be available for download with links to the source repository.

## License

GNU and/or GPL 2.0

The external libraries used in `vendor/` remain under their own licenses. They should not be sold as part of the certificate for this component.

## Current Status, Issues, and Bugs

LDP-1 handles handshake, transfer, SACK, retransmission, and negotiated rekey. The hybrid profile rejects a wrong public key and a tampered signature. The test showing this has passed on Windows.

`Ldp1UdpTransport` is the UDP socket used by the MFT server, the CLI, and the DMZ gateway. Congestion control tied to the session, a kill message, and constant-length padding are still missing. The classic profile does not sign the transcript.
