/**
 * LDP Agent Server
 * Server that starts on every node and listens for commands from the virtual desktop
 * Also works in demo mode on 127.0.0.1, a local IP, or a public IP
 */

const net = require('net');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

class LDPAgentServer {
  constructor(nodeId, nodeIp, basePort = 8888) {
    this.nodeId = nodeId;
    this.nodeIp = nodeIp;
    this.port = basePort + parseInt(nodeId) || 8888;
    this.server = null;
    this.virtualFileSystem = new Map(); // path -> {type, name, size, modified, encrypted}
    this.basePath = path.join(__dirname, '..', 'nodes', `node-${nodeId}`);
    this.running = false;
    this.transfers = new Map(); // transferId -> {status, progress}
  }

  async initialize() {
    try {
      await fs.mkdir(this.basePath, { recursive: true });
      for (const folder of ['inbox', 'outbox', 'quarantine', 'archive', 'ghost']) {
        await fs.mkdir(path.join(this.basePath, folder), { recursive: true });
      }
      console.log(`[Agent ${this.nodeId}] Initialized on ${this.nodeIp}:${this.port}, basePath: ${this.basePath}`);
    } catch (error) {
      console.error(`[Agent ${this.nodeId}] Directory creation error:`, error.message);
    }
  }

  sha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  sendPeerCommand(ip, port, command) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: ip, port }, () => {
        socket.write(JSON.stringify(command) + '\n');
      });
      let buffer = '';
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Timeout peer ${ip}:${port}`));
      }, 8000);
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        if (buffer.includes('\n')) {
          clearTimeout(timer);
          socket.end();
          try {
            resolve(JSON.parse(buffer.trim()));
          } catch (error) {
            reject(error);
          }
        }
      });
      socket.on('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  async start() {
    if (this.running) {
      console.log(`[Agent ${this.nodeId}] Already running`);
      return;
    }

    await this.initialize();

    this.server = net.createServer((socket) => {
      console.log(`[Agent ${this.nodeId}] Connection received from ${socket.remoteAddress}:${socket.remotePort}`);
      
      let buffer = '';
      
      socket.on('data', async (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
          if (line.trim()) {
            try {
              const command = JSON.parse(line);
              await this.handleCommand(socket, command);
            } catch (error) {
              console.error(`[Agent ${this.nodeId}] Command parse error:`, error.message);
              this.sendResponse(socket, { error: 'Invalid command format' });
            }
          }
        }
      });

      socket.on('error', (error) => {
        console.error(`[Agent ${this.nodeId}] Socket error:`, error.message);
      });

      socket.on('close', () => {
        console.log(`[Agent ${this.nodeId}] Connection closed`);
      });
    });

    const bindHost = this.nodeIp === '127.0.0.1' || this.nodeIp === '0.0.0.0' ? this.nodeIp : '127.0.0.1';
    this.server.listen(this.port, bindHost, () => {
      this.running = true;
      console.log(`[Agent ${this.nodeId}] Server listening on ${bindHost}:${this.port}`);
    });

    this.server.on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`[Agent ${this.nodeId}] Port ${this.port} already in use`);
      } else {
        console.error(`[Agent ${this.nodeId}] Server error:`, error.message);
      }
    });
  }

  async stop() {
    if (this.server) {
      this.running = false;
      return new Promise((resolve) => {
        this.server.close(() => {
          console.log(`[Agent ${this.nodeId}] Server stopped`);
          resolve();
        });
      });
    }
  }

  sendResponse(socket, response) {
    socket.write(JSON.stringify(response) + '\n');
  }

  async handleCommand(socket, command) {
    const { type, payload } = command;

    try {
      switch (type) {
        case 'PING':
          this.sendResponse(socket, { type: 'PONG', nodeId: this.nodeId, status: 'ONLINE' });
          break;

        case 'LIST_FILES':
          await this.handleListFiles(socket, payload);
          break;

        case 'CREATE_FOLDER':
          await this.handleCreateFolder(socket, payload);
          break;

        case 'UPLOAD_FILE':
          await this.handleUploadFile(socket, payload);
          break;

        case 'DOWNLOAD_FILE':
          await this.handleDownloadFile(socket, payload);
          break;

        case 'TRANSFER_FILE':
          await this.handleTransferFile(socket, payload);
          break;

        case 'RECEIVE_FILE':
          await this.handleReceiveFile(socket, payload);
          break;

        case 'HASH_FILE':
          await this.handleHashFile(socket, payload);
          break;

        case 'DECRYPT_FILE':
          await this.handleDecryptFile(socket, payload);
          break;

        case 'GET_STATUS':
          this.sendResponse(socket, {
            type: 'STATUS',
            nodeId: this.nodeId,
            status: 'ONLINE',
            ip: this.nodeIp,
            port: this.port
          });
          break;

        default:
          this.sendResponse(socket, { error: `Unknown command: ${type}` });
      }
    } catch (error) {
      console.error(`[Agent ${this.nodeId}] Command error ${type}:`, error.message);
      this.sendResponse(socket, { error: error.message });
    }
  }

  async handleListFiles(socket, payload) {
    const { path: folderPath = '/' } = payload || {};
    const fullPath = this.resolvePath(folderPath);
    
    try {
      const entries = await fs.readdir(fullPath, { withFileTypes: true });
      const files = [];

      for (const entry of entries) {
        const entryPath = path.join(fullPath, entry.name);
        const relativePath = path.relative(this.basePath, entryPath).replace(/\\/g, '/');
        const stats = await fs.stat(entryPath);
        
        let checksum;
        if (entry.isFile()) {
          checksum = this.sha256(await fs.readFile(entryPath));
        }
        files.push({
          id: crypto.createHash('md5').update(relativePath).digest('hex'),
          name: entry.name,
          type: entry.isDirectory() ? 'folder' : 'file',
          path: '/' + relativePath,
          size: entry.isFile() ? stats.size : undefined,
          modified: stats.mtime.toISOString(),
          checksum
        });
      }

      this.sendResponse(socket, { type: 'FILES_LIST', files });
    } catch (error) {
      this.sendResponse(socket, { error: `Cannot list files: ${error.message}` });
    }
  }

  async handleCreateFolder(socket, payload) {
    const { name, path: parentPath = '/' } = payload || {};
    const fullPath = this.resolvePath(parentPath === '/' ? name : path.join(parentPath, name));

    try {
      await fs.mkdir(fullPath, { recursive: true });
      this.sendResponse(socket, { type: 'FOLDER_CREATED', path: '/' + path.relative(this.basePath, fullPath).replace(/\\/g, '/') });
    } catch (error) {
      this.sendResponse(socket, { error: `Cannot create folder: ${error.message}` });
    }
  }

  async handleUploadFile(socket, payload) {
    const { name, path: folderPath = '/', data, size } = payload || {};
    const fullPath = this.resolvePath(path.join(folderPath, name));

    try {
      const buffer = Buffer.from(data, 'base64');
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, buffer);
      this.sendResponse(socket, { type: 'FILE_UPLOADED', path: '/' + path.relative(this.basePath, fullPath).replace(/\\/g, '/') });
    } catch (error) {
      this.sendResponse(socket, { error: `Cannot upload file: ${error.message}` });
    }
  }

  async handleDownloadFile(socket, payload) {
    const { path: filePath } = payload || {};
    const fullPath = this.resolvePath(filePath);

    try {
      const data = await fs.readFile(fullPath);
      const base64Data = data.toString('base64');
      this.sendResponse(socket, { type: 'FILE_DATA', data: base64Data, size: data.length });
    } catch (error) {
      this.sendResponse(socket, { error: `Cannot download file: ${error.message}` });
    }
  }

  async handleTransferFile(socket, payload) {
    const {
      transferId = `transfer-${Date.now()}`,
      fromPath,
      toNodeId,
      toNodeIp = '127.0.0.1',
      toPort,
      toPath
    } = payload || {};

    const sourcePath = this.resolvePath(fromPath);
    const data = await fs.readFile(sourcePath);
    const checksum = this.sha256(data);
    const fileName = path.basename(sourcePath);
    const ghostRel = path.join('ghost', String(transferId), fileName);
    const ghostFull = this.resolvePath(ghostRel);
    await fs.mkdir(path.dirname(ghostFull), { recursive: true });
    await fs.writeFile(ghostFull, data);

    const destPort = toPort || (8888 + parseInt(toNodeId, 10) || 8888);
    const destPath = toPath || `/inbox/${fileName}`;
    this.transfers.set(transferId, { status: 'in_progress', progress: 10, checksum });

    const ack = await this.sendPeerCommand(toNodeIp === this.nodeIp ? '127.0.0.1' : toNodeIp, destPort, {
      type: 'RECEIVE_FILE',
      payload: {
        transferId,
        path: destPath,
        name: fileName,
        data: data.toString('base64'),
        checksum,
        size: data.length
      }
    });

    if (ack.error || ack.success !== true || ack.checksum !== checksum) {
      this.transfers.set(transferId, { status: 'failed', progress: 100, checksum });
      this.sendResponse(socket, {
        type: 'TRANSFER_FAILED',
        transferId,
        error: ack.error || 'Destination checksum differs from the ghost',
        checksum,
        destChecksum: ack.checksum
      });
      return;
    }

    this.transfers.set(transferId, { status: 'completed', progress: 100, checksum });
    this.sendResponse(socket, {
      type: 'TRANSFER_COMPLETED',
      transferId,
      status: 'completed',
      checksum,
      destChecksum: ack.checksum,
      ghostPath: '/' + ghostRel.replace(/\\/g, '/'),
      destPath: ack.path
    });
  }

  async handleReceiveFile(socket, payload) {
    const { path: destPath, data, checksum, name } = payload || {};
    const target = destPath || `/inbox/${name || 'received.bin'}`;
    const fullPath = this.resolvePath(target);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    const buffer = Buffer.from(data || '', 'base64');
    const actual = this.sha256(buffer);
    if (checksum && actual !== checksum) {
      this.sendResponse(socket, { type: 'RECEIVE_ACK', success: false, error: 'Invalid checksum', checksum: actual });
      return;
    }
    await fs.writeFile(fullPath, buffer);
    this.sendResponse(socket, {
      type: 'RECEIVE_ACK',
      success: true,
      checksum: actual,
      path: '/' + path.relative(this.basePath, fullPath).replace(/\\/g, '/'),
      size: buffer.length
    });
  }

  async handleHashFile(socket, payload) {
    const { path: filePath } = payload || {};
    const fullPath = this.resolvePath(filePath);
    const data = await fs.readFile(fullPath);
    this.sendResponse(socket, {
      type: 'FILE_HASH',
      path: filePath,
      checksum: this.sha256(data),
      size: data.length
    });
  }

  async handleDecryptFile(socket, payload) {
    const { path: filePath, key } = payload || {};
    
    // In production, the file would actually be decrypted here
    // For now we simulate decryption
    this.sendResponse(socket, { 
      type: 'FILE_DECRYPTED', 
      path: filePath,
      success: true
    });
  }

  resolvePath(relativePath) {
    const base = path.resolve(this.basePath);
    if (relativePath == null || relativePath === '/' || relativePath === '') {
      return base;
    }
    const cleanPath = String(relativePath).replace(/^[/\\]+/, '');
    const resolved = path.resolve(base, cleanPath);
    const relative = path.relative(base, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Path escapes node root');
    }
    return resolved;
  }
}

// If run directly, start the agent
if (require.main === module) {
  const nodeId = process.argv[2] || '1';
  const nodeIp = process.argv[3] || '127.0.0.1';
  const agent = new LDPAgentServer(nodeId, nodeIp);
  
  agent.start().catch(console.error);
  
  process.on('SIGINT', async () => {
    console.log('\n[Agent] Shutting down...');
    await agent.stop();
    process.exit(0);
  });
  
  process.on('SIGTERM', async () => {
    console.log('\n[Agent] Shutting down...');
    await agent.stop();
    process.exit(0);
  });
}

module.exports = LDPAgentServer;

