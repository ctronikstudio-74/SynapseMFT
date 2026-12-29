# LDP virtual desktop (TypeScript)

SynapseMFT governance console for defining and operating a network of LDP MFT servers.

## Screenshots

Captured on the interbank use case.

![Sign-in](../doc/screenshots/typescript-desktop/01-login.png)

![Dashboard](../doc/screenshots/typescript-desktop/02-dashboard.png)

![Node desktop](../doc/screenshots/typescript-desktop/03-node-desktop.png)

![Node properties](../doc/screenshots/typescript-desktop/04-node-properties.png)

![Network and policy](../doc/screenshots/typescript-desktop/05-network-policy.png)

![Transfers](../doc/screenshots/typescript-desktop/06-transfers.png)

![Schedules](../doc/screenshots/typescript-desktop/07-schedules.png)

![Compliance](../doc/screenshots/typescript-desktop/08-compliance.png)

![Legal log](../doc/screenshots/typescript-desktop/09-legal-log.png)

![Forensics](../doc/screenshots/typescript-desktop/10-forensics.png)

![Use cases](../doc/screenshots/typescript-desktop/11-use-cases.png)

## Start

```bash
npm install
npm run proxy
npm run dev
```

The UI is at `http://localhost:3000`. The proxy is at `http://localhost:3001`. Network state is stored encrypted in the browser.

For the always-on central MFT server:

```bash
npm run orchestrator
```

The orchestrator listens on `http://localhost:3010`. In the console, set transfer mode to **CENTRAL** and keep the orchestrator URL.

After sign-in, click **Start node runtime**. Each job copies bytes to the destination node over LDP-1 HybridPq1, writes the ghost, and compares SHA-256.

Demo IdP: `admin/0000`, `operatore.a/1111`, `operatore.b/1111`, `auditor/2222`, `forense/3333`.

## What the console governs

- Editable MFT server nodes: role, Classic/HybridPq1 profile, inbox/outbox, retention, HSM, four-eyes, kill switch
- Visual network with link policy
- Point-to-point, fan-out, fan-in, store-and-forward, broadcast transfers
- Immediate, once, daily, business days, end-of-day, calendar window, and 5-field cron schedules
- Proprietary, RabbitMQ, Kafka, or IBM MQ queues
- P2P execution on the desktop, or CENTRAL execution on the orchestrator
- Ghost copies with checksum verification and original-file lock
- File registry, encrypted backup and restore
- Hash-chained legal log, exportable
- Console compliance checks: SOX / GDPR / PCI-DSS / HIPAA / Basel III / MiFID II (not an external certification)
- Use cases: interbank network, OEM dealers, agencies and branches

## Tests

```bash
npm test
```

File agents remain in `src/ldp-agent-server.js` and `src/agent-proxy-server.js`. The live file plane uses `ldp_mft_cli` and LDP-1. The governance suite can also run in simulation when the runtime is offline.
