# SynapseMFT

SynapseMFT is a managed file transfer stack built on **LDP-1**, a native C++ post-quantum protocol. The protocol library is open source. The SynapseMFT Governance Suite and the two virtual desktops are the commercial control plane for an MFT network.

This repository contains:

| Path | Role |
| --- | --- |
| `ldp/` | LDP-1 session engine, UDP transport, MFT server, CLI, DMZ gateway |
| `ldp-sdk/` | Public SDK, bindings, loopback tools, public benchmark |
| `ldp-desktop/` | TypeScript/React virtual desktop and governance console |
| `ldp-desktop-csharp/` | C#/WPF virtual desktop, kept parallel to the TypeScript console |
| `ldp-cpp/` | C++ agent API and Synapse event bus |
| `site/` | Product website |
| `doc/` | Sales sheet, slide deck, architecture notes |

More protocol detail is in [`ldp/README.md`](ldp/README.md). The SDK ten-minute path is in [`ldp-sdk/README.md`](ldp-sdk/README.md).

## LDP-1

LDP-1 moves files over UDP datagrams. The supported profile for production MFT nodes is **HybridPq1**:

- key exchange: X25519 and ML-KEM-768
- identity: ML-DSA-65, public keys pinned before the handshake
- data: XChaCha20-Poly1305
- integrity: SHA-256 of the file in Close, plus SACK retransmission and negotiated rekey

The classic profile uses X25519 without identity signatures. LDP-1 implements the algorithms of FIPS 203 and FIPS 204. This build is **not** a CMVP certified module and is **not** “FIPS 140 validated”.

On Windows, from `ldp/`:

```bat
build_ldp1.bat
```

That produces `ldp1`, `ldp1_tests.exe`, `ldp_mft_server.exe`, `ldp_mft_cli.exe`, and `ldp_dmz_gateway.exe` in `ldp/build`.

## Virtual desktop

WARNING!!
Virtual Desktop is just a sample of what it can be developed on the ldp custom synapse protocol, the app is in two languages, typescript and c# but can be not fully functional, it's a prototype, free and opensource to introduce future development of an MFT suite based on SynapseMFT ldp protocol.

The virtual desktop is an operator console for a network of LDP MFT nodes. Each node is an editable server with role, profile, inbox/outbox, retention, HSM flag, four-eyes, kill switch, and legal hold. The canvas shows the nodes and the links. Transfers, schedules, queues, ghosts, registry, backup, audit, compliance, and forensics all operate on that network.



### TypeScript console screenshots

Captured from `ldp-desktop` on the interbank use case.

![Sign-in](doc/screenshots/typescript-desktop/01-login.png)

![Dashboard](doc/screenshots/typescript-desktop/02-dashboard.png)

![Node desktop](doc/screenshots/typescript-desktop/03-node-desktop.png)

![Node properties](doc/screenshots/typescript-desktop/04-node-properties.png)

![Network and policy](doc/screenshots/typescript-desktop/05-network-policy.png)

![Transfers](doc/screenshots/typescript-desktop/06-transfers.png)

![Schedules](doc/screenshots/typescript-desktop/07-schedules.png)

![Compliance](doc/screenshots/typescript-desktop/08-compliance.png)

![Legal log](doc/screenshots/typescript-desktop/09-legal-log.png)

![Forensics](doc/screenshots/typescript-desktop/10-forensics.png)

![Use cases](doc/screenshots/typescript-desktop/11-use-cases.png)

Two consoles implement the same views:

1. **TypeScript / React** in `ldp-desktop`
2. **C# / WPF** in `ldp-desktop-csharp`

Both talk to the same LDP-1 file plane. File bytes travel through `ldp_mft_cli` and HybridPq1 sessions. JSON is used only for console control, never as the file transport.

### How the TypeScript console works

```bat
cd ldp-desktop
npm install
npm run proxy
npm run dev
```

- UI: `http://localhost:3000`
- Proxy: `http://localhost:3001` (the browser cannot open the node TCP/UDP sockets directly)
- Optional central server: `npm run orchestrator` on `http://localhost:3010`

After sign-in, **Start node runtime** launches one LDP-1 MFT server per node. A live transfer:

1. Creates a ghost copy and locks the original file
2. Puts the bytes on the source node over LDP-1
3. Transfers the ghost to the destination inbox
4. Compares SHA-256 of ghost and destination
5. Releases the lock only after verification
6. Catalogs the file in the registry, writes a signed audit event, and backs up critical jobs

Network state is stored encrypted in the browser (AES-GCM with integrity).

### How the C# console works

```bat
cd ldp-desktop-csharp
dotnet build
dotnet run
```

- Suite state: `%AppData%\LDPDesktop\suite-state.json` (DPAPI)
- Node files: `%LocalAppData%\LDPDesktop\nodes`
- **Start node runtime** starts the same LDP-1 servers used by the TypeScript console

The C# views match the TypeScript views: Dashboard, Node desktop, Node properties, Network and policy, Transfers, Schedules, Queues, File registry, Backup and restore, Ghost copies, Legal log, Compliance, Approvals, Alerts and incidents, Legal receipts, Chain of custody, Quarantine, Node identities, Reports and export, Forensics, Use cases, LDP assessment.

### Console IdP

Demo identities (salted hash, lockout after 5 failures, 30-minute session):

| Identity | Password | Role |
| --- | --- | --- |
| `admin` | `0000` | Administrator |
| `operatore.a` | `1111` | Operator |
| `operatore.b` | `1111` | Approver |
| `auditor` | `2222` | Auditor |
| `forense` | `3333` | Forensic examiner |

### Scheduler, queues, P2P and CENTRAL

- Schedule kinds: immediate, once, hourly, daily, weekly, monthly, business days, end of day, 5-field cron, calendar window
- Recurring jobs reschedule after `COMPLETED`. Immediate and once jobs stay `COMPLETED`
- Queue backends: proprietary SynapseMFT queue, RabbitMQ, Apache Kafka, or IBM MQ
- **P2P**: the desktop executes transfers on the local node runtime
- **CENTRAL**: the desktop is a client of `npm run orchestrator` on the always-on MFT server. The orchestrator owns the live LDP-1 processes

### Governance features on the desktop

- Ghost File System with original-file lock
- File registry with classification and sensitive-data detection (IBAN, PAN, email, tax code, health, secret, classified)
- Encrypted backup and verified restore (LOCAL / ARCHIVE / DR)
- Hash-chained legal log with per-event signature
- Automatic console checks for SOX, GDPR, PCI-DSS, HIPAA, Basel III, and MiFID II. These are operational checks, not an external certification
- Forensic cases, freeze, write-once evidence, seal verification, NTP-attested clock

## Use cases

- Correspondent bank: four-eyes, DMZ, legal archive, supervisory reports
- Dealer network: price lists, recalls, regional hubs
- Agency and branches: circulars, retention, legal hold
- Forensic investigation: freeze, chain of custody, forensic bag

## License

The LDP-1 core is released under GPL-3.0. Third-party libraries in `vendor/` keep their own licenses.

PLEASE DONATE!!
CTronik is a new startup that will develop innovative software, please donate to support us, contact us to know how to donate..
Thank you!

www.ctronik.com
