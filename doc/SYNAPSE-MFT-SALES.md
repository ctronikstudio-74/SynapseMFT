# SynapseMFT — product sheet

SynapseMFT is a sample of the future commercial governance suite for file-transfer networks based on LDP Protocol. The LDP-1 protocol remains open source. The sellable product is the control plane: nodes, policy, IdP, DMZ, ghost copies, legal audit, SLA, quarantine, and forensic case files.

## What the customer buys

- File transfer on **LDP-1 HybridPq1**: X25519 + ML-KEM-768, ML-DSA-65 identity pinned before the handshake, XChaCha20-Poly1305 AEAD, SACK, rekey, and Close with SHA-256.
- **MFT server** `ldp_mft_server`: inbox, outbox, quarantine, archive, ghost, peer admission from `peers.map`.
- **DMZ gateway** `ldp_dmz_gateway`: forwards only `LDP1` datagrams from allow-listed IPs, with a rate limit.
- **Console IdP**: salted password hash, lockout after 5 attempts, 30-minute session, five-role RBAC.
- **NTP forensic clock**: SNTP attestation written into the case file.
- **Encrypted state**: DPAPI on the Windows console, AES-GCM with integrity on the browser console.
- Two parallel consoles: TypeScript/React and C#/WPF, with instrument dashboard (gauges, VU meters, bars, potentiometer) and status icons on the top bar.
- **Scheduler**: next run, retry, pause, 5-field cron, and reschedule of recurring jobs.
- **Queues**: proprietary SynapseMFT queue, or RabbitMQ, Apache Kafka, or IBM MQ.
- **Two modes**: peer-to-peer on the console, or client of the always-on central service `npm run orchestrator` on the MFT server machine.
- **Ghost File System**: ghost copy, lock of the original file, transfer, SHA-256 verification, release only after verification.
- **File registry**: automatic catalog, metadata, classification, sensitive-data detection, and search.
- **Backup and restore**: encrypted backup of critical transfers, retention, local/archive/DR storage, restore with verification.
- **Automatic compliance**: SOX, GDPR, PCI-DSS, HIPAA, Basel III, and MiFID II checks on the console. This is not an external certification.
- **Signed audit**: hash chain, operator tracking, per-event signature, automatic verification, legal export.
- Presentation: `doc/SYNAPSE-MFT-SLIDES.html`.

## Operational security

The file plane does not use JSON. Put, hash, and transfer go through `ldp_mft_cli` on LDP-1 sessions. Paths are confined: no `..`, no drive letters. Unadmitted peers are rejected. ML-DSA keys stay on the node. The gateway drops traffic that is not LDP-1.

LDP-1 implements the FIPS 203 and FIPS 204 algorithms. This build is not a CMVP certified module and is not “FIPS 140 validated”.

## Use cases

- Correspondent bank: four-eyes, DMZ, legal archive, supervisory reports.
- Dealer network: price lists, recalls, regional hubs.
- Agency with branches: circulars, retention, legal hold.
- Forensic investigation: freeze, write-blocker, chain of custody, seal, forensic bag.

## Demo start

1. `ldp/build_ldp1.bat`
2. TypeScript console: `npm run proxy` and `npm run dev` in `ldp-desktop`. For central-server mode: `npm run orchestrator`
3. C# console: `dotnet run` in `ldp-desktop-csharp`
4. Demo IdP: `admin/0000`, `operatore.a/1111`, `operatore.b/1111`, `auditor/2222`, `forense/3333`

## Website message

SynapseMFT puts file transfer where proof, perimeter, and control are required. Every file travels on LDP-1. Every operator signs in through the IdP. Every case file carries an attested clock. The DMZ lets only the protocol through.
