# LDP agent system

This system implements an agent architecture in which every node is a real LDP agent that starts on the machine that matches its IP.

## Architecture

### Components

1. **LDP Agent Server** (`ldp-agent-server.js`)
   - TCP server that listens on each node
   - Handles commands from the virtual desktop
   - Runs real operations on the node file system
   - Also works in demo mode (127.0.0.1, local IP, public IP)

2. **LDP Agent Manager** (`ldp-agent-manager.js`)
   - Instantiates agents and talks to them
   - Starts and stops agent processes
   - Manages socket connections

3. **Agent Proxy Server** (`agent-proxy-server.js`)
   - HTTP server that proxies between the browser and the agents
   - Required because the browser cannot open TCP directly
   - Exposes a REST API for the desktop

4. **LDP Client** (`ldp-client.ts`)
   - TypeScript client for the agents
   - Uses fetch through the proxy server

The live file plane of the governance suite uses LDP-1 HybridPq1 through `ldp_mft_cli`. JSON agent commands are control only.

## Install

```bash
cd ldp-desktop
npm install
```

## Start

### 1. Start the proxy server

```bash
npm run proxy
```

The server is available at `http://localhost:3001`

### 2. Start the desktop

```bash
npm run dev
```

### 3. Start agents manually (optional)

Agents start automatically when you add a node in the desktop and start the node runtime.
To start an agent manually:

```bash
npm run agent <nodeId> <nodeIp>
```

Example:

```bash
npm run agent 1 127.0.0.1
npm run agent 2 192.168.1.100
```

## Demo mode

The system also works in demo mode where every node is on the same machine:

- `127.0.0.1` - localhost
- local IP (for example `192.168.1.x`)
- public IP

Each node is treated as a separate machine even when they share the same host.

## Supported commands

- `PING` - Check agent status
- `LIST_FILES` - List files in a folder
- `CREATE_FOLDER` - Create a folder
- `UPLOAD_FILE` - Upload a file
- `DOWNLOAD_FILE` - Download a file
- `TRANSFER_FILE` - Transfer a file between nodes over LDP-1
- `DECRYPT_FILE` - Decrypt a file with a key
- `GET_STATUS` - Get node status

## Virtual file system layout

Each node has a dedicated directory under the node data root (`%TEMP%\synapse-mft-nodes` for the live MFT runtime).

## Notes

- Agents use incremental ports: `8888 + nodeId`
- The proxy server is on port `3001`
- Live file transfers use LDP-1
- The system supports immediate and scheduled transfers
