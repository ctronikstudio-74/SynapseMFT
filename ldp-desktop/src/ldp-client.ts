/**
 * LDP Client
 * TypeScript client for communicating with LDP agents from the desktop
 */

export interface LDPCommand {
  type: string;
  payload?: any;
}

export interface LDPResponse {
  type?: string;
  error?: string;
  [key: string]: any;
}

export class LDPClient {
  private basePort: number = 8888;

  async sendCommand(nodeId: string, nodeIp: string, command: LDPCommand): Promise<LDPResponse> {
    const port = this.basePort + parseInt(nodeId) || this.basePort;
    
    // In the browser, we use the fetch API through a proxy server
    // For now we use an HTTP call through a proxy server
    try {
      const response = await fetch(`http://localhost:3001/api/agent/${nodeId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ip: nodeIp,
          port: port,
          command: command
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[LDPClient] Error sending command to ${nodeId}:`, error);
      throw error;
    }
  }

  async ping(nodeId: string, nodeIp: string): Promise<boolean> {
    try {
      const response = await this.sendCommand(nodeId, nodeIp, { type: 'PING' });
      return response.type === 'PONG';
    } catch (error) {
      return false;
    }
  }

  async listFiles(nodeId: string, nodeIp: string, folderPath: string = '/'): Promise<any[]> {
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'LIST_FILES',
      payload: { path: folderPath }
    });
    return response.files || [];
  }

  async createFolder(nodeId: string, nodeIp: string, name: string, parentPath: string = '/'): Promise<string> {
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'CREATE_FOLDER',
      payload: { name, path: parentPath }
    });
    return response.path || '';
  }

  async uploadFile(nodeId: string, nodeIp: string, file: File, folderPath: string = '/'): Promise<string> {
    const arrayBuffer = await file.arrayBuffer();
    const base64Data = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)));
    
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'UPLOAD_FILE',
      payload: {
        name: file.name,
        path: folderPath,
        data: base64Data,
        size: file.size
      }
    });
    return response.path || '';
  }

  async downloadFile(nodeId: string, nodeIp: string, filePath: string): Promise<Blob> {
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'DOWNLOAD_FILE',
      payload: { path: filePath }
    });
    
    const binaryString = atob(response.data);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return new Blob([bytes]);
  }

  async transferFile(
    nodeId: string,
    nodeIp: string,
    fromPath: string,
    toNodeId: string,
    toNodeIp: string,
    toPath: string,
    decryptionKey?: string
  ): Promise<string> {
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'TRANSFER_FILE',
      payload: {
        transferId: `transfer-${Date.now()}-${Math.random()}`,
        fromPath,
        toNodeId,
        toPath,
        decryptionKey
      }
    });
    return response.transferId || '';
  }

  async decryptFile(nodeId: string, nodeIp: string, filePath: string, key: string): Promise<boolean> {
    const response = await this.sendCommand(nodeId, nodeIp, {
      type: 'DECRYPT_FILE',
      payload: { path: filePath, key }
    });
    return response.success === true;
  }

  async getStatus(nodeId: string, nodeIp: string): Promise<any> {
    return await this.sendCommand(nodeId, nodeIp, { type: 'GET_STATUS' });
  }
}

