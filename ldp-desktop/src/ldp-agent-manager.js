/**
 * LDP Agent Manager
 * Handles instantiation and communication with LDP agents
 */

const { spawn } = require('child_process');
const net = require('net');
const path = require('path');

class LDPAgentManager {
  constructor() {
    this.agents = new Map(); // nodeId -> {process, ip, port, socket}
    this.basePort = 8888;
  }

  async startAgent(nodeId, nodeIp) {
    if (this.agents.has(nodeId)) {
      console.log(`[Manager] Agent ${nodeId} already active`);
      return this.agents.get(nodeId);
    }

    const port = this.basePort + parseInt(nodeId) || this.basePort;
    const agentPath = path.join(__dirname, 'ldp-agent-server.js');
    const connectHost = '127.0.0.1';

    console.log(`[Manager] Starting agent ${nodeId} on ${nodeIp}:${port}`);

    // Start the agent process
    const agentProcess = spawn('node', [agentPath, nodeId, nodeIp], {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    agentProcess.stdout.on('data', (data) => {
      console.log(`[Agent ${nodeId}] ${data.toString().trim()}`);
    });

    agentProcess.stderr.on('data', (data) => {
      console.error(`[Agent ${nodeId} ERROR] ${data.toString().trim()}`);
    });

    agentProcess.on('exit', (code) => {
      console.log(`[Manager] Agent ${nodeId} exited with code ${code}`);
      this.agents.delete(nodeId);
    });

    // Wait until the agent is ready
    await this.waitForAgent(connectHost, port, 5000);

    const agentInfo = {
      process: agentProcess,
      ip: connectHost,
      advertisedIp: nodeIp,
      port: port,
      socket: null
    };

    this.agents.set(nodeId, agentInfo);
    return agentInfo;
  }

  async stopAgent(nodeId) {
    const agent = this.agents.get(nodeId);
    if (agent) {
      console.log(`[Manager] Stopping agent ${nodeId}`);
      agent.process.kill();
      if (agent.socket) {
        agent.socket.destroy();
      }
      this.agents.delete(nodeId);
    }
  }

  async stopAllAgents() {
    console.log('[Manager] Stopping all agents...');
    for (const nodeId of this.agents.keys()) {
      await this.stopAgent(nodeId);
    }
  }

  async waitForAgent(ip, port, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const startTime = Date.now();
      
      const tryConnect = () => {
        const socket = new net.Socket();
        
        socket.setTimeout(1000);
        
        socket.on('connect', () => {
          socket.destroy();
          resolve();
        });
        
        socket.on('timeout', () => {
          socket.destroy();
          if (Date.now() - startTime < timeout) {
            setTimeout(tryConnect, 500);
          } else {
            reject(new Error(`Timeout waiting for agent on ${ip}:${port}`));
          }
        });
        
        socket.on('error', () => {
          socket.destroy();
          if (Date.now() - startTime < timeout) {
            setTimeout(tryConnect, 500);
          } else {
            reject(new Error(`Agent connection error on ${ip}:${port}`));
          }
        });
        
        socket.connect(port, ip);
      };
      
      tryConnect();
    });
  }

  async sendCommand(nodeId, command, nodeIp = null) {
    const agent = this.agents.get(nodeId);
    if (!agent) {
      // Try to start the agent if it does not exist
      const ip = nodeIp || '127.0.0.1';
      await this.startAgent(nodeId, ip);
      const newAgent = this.agents.get(nodeId);
      if (!newAgent) {
        throw new Error(`Unable to start agent ${nodeId}`);
      }
      return this.sendCommand(nodeId, command, ip);
    }

    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      
      socket.setTimeout(20000);
      
      socket.on('connect', () => {
        let buffer = '';
        
        socket.on('data', (data) => {
          buffer += data.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          
          for (const line of lines) {
            if (line.trim()) {
              try {
                const response = JSON.parse(line);
                socket.destroy();
                resolve(response);
              } catch (error) {
                // Keep accumulating data
              }
            }
          }
        });
        
        socket.on('error', (error) => {
          socket.destroy();
          reject(error);
        });
        
        socket.on('timeout', () => {
          socket.destroy();
          reject(new Error('Command timeout'));
        });
        
        // Send command
        socket.write(JSON.stringify(command) + '\n');
      });
      
      socket.on('error', (error) => {
        reject(error);
      });
      
      socket.connect(agent.port, agent.ip);
    });
  }

  getAgentInfo(nodeId) {
    return this.agents.get(nodeId);
  }

  getAllAgents() {
    return Array.from(this.agents.entries()).map(([id, info]) => ({
      nodeId: id,
      ip: info.ip,
      port: info.port
    }));
  }
}

module.exports = LDPAgentManager;

