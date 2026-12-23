# LDP Agent Server and agentic EventBus

The control plane for models is the `synapse::bus` library in `include/synapse`. The open LDP protocol moves bytes; this bus moves intents, approvals, and receipts.

```bat
build_bus.bat
```

The command builds `synapse_bus_tests` and runs it. `SynapseEventBusService` in `src/SynapseEventBus.h` is the earlier in-process bus and is not this control plane.

## Node API

C++ implementation of the LDP agent system with a REST API to manage nodes.

## Structure

- `LDPAgentServer` - Agent server that listens for TCP commands on each node
- `LDPAgentManager` - Instantiates agents and talks to them
- `LDPApiServer` - HTTP REST server that exposes the API to external clients

## Compilation

### Requirements
- CMake 3.15+
- C++17 compiler (GCC, Clang, MSVC)
- OpenSSL (optional, for hashing)

### Build

```bash
mkdir build
cd build
cmake ..
cmake --build .
```

### Executable

The `ldp-api-server` executable is in `build/` (or `build/Debug/` on Windows).

## Start

```bash
./ldp-api-server [port]
```

Default: port 3002

## API Endpoints

- `POST /api/agents/start` - Start an agent
  ```json
  {"nodeId": "1", "nodeIp": "127.0.0.1"}
  ```

- `POST /api/agents/stop` - Stop an agent
  ```json
  {"nodeId": "1"}
  ```

- `GET /api/agents` - List active agents

- `POST /api/agent/:nodeId` - Send a command to an agent
  ```json
  {"ip": "127.0.0.1", "command": "{\"type\":\"PING\"}"}
  ```

## Agent commands

- `PING` - Check status
- `LIST_FILES` - List files in a folder
- `CREATE_FOLDER` - Create a folder
- `UPLOAD_FILE` - Upload a file
- `DOWNLOAD_FILE` - Download a file
- `TRANSFER_FILE` - Transfer a file between nodes
- `DECRYPT_FILE` - Decrypt a file
- `GET_STATUS` - Get node status

## Notes

- Agents use incremental ports: `8888 + nodeId`
- Virtual file system in `nodes/node-<id>/`
- Demo mode is supported (every node on the same machine)

##########################################################################
## Agentic event bus
##########################################################################
The control plane is `synapse::bus::AgenticEventBus`, in `include/synapse/bus.hpp`. It builds with `build_bus.bat`.
The specification is `.claude/specs/agentic-event-bus/` and the context that lists the files under `.claude` is `.claude/steering/contest.md`.
Behavior and limits are in `doc/SYNAPSEMFT_EVENTBUS_AGENTICO.md`.
