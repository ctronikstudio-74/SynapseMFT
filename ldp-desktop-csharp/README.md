# LDP virtual desktop (C#)

WPF SynapseMFT governance console, aligned with the TypeScript desktop in `ldp-desktop`.

## Start

```bash
dotnet build
dotnet run
```

Network state is saved in `%AppData%\LDPDesktop\suite-state.json` and protected with DPAPI.

**Start node runtime** starts one LDP-1 MFT server per node. Jobs copy bytes to the destination, write the ghost, and compare SHA-256. Node files live in `%LocalAppData%\LDPDesktop\nodes`.

Demo IdP: `admin/0000`, `operatore.a/1111`, `operatore.b/1111`, `auditor/2222`, `forense/3333`.

For CENTRAL mode, start `npm run orchestrator` in `ldp-desktop` and point the console at `http://localhost:3010`.

## Parity with the TypeScript desktop

Same views: Dashboard, Node desktop, Node properties, Network and policy, Transfers, Schedules, Queues, File registry, Backup and restore, Ghost copies, Legal log, Compliance, Approvals, Alerts and incidents, Legal receipts, Chain of custody, Quarantine, Node identities, Reports and export, Forensics, Use cases, LDP assessment.

Same use cases: interbank network, OEM dealers, agencies and branches, free network.

Same engine: LDP MFT server definition, four-eyes, ghost, kill switch, legal hold, hash-chained log, scheduler, queues, registry, backup, forensics.
