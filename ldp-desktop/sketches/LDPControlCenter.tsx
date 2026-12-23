import React, { useEffect, useState } from 'react';
interface LDPNode {
  id: string;
  status: 'ONLINE' | 'OFFLINE' | 'TRANSFERRING' | 'COMPROMISED';
  throughput: number;
  lastSeen: string;
}
const LDPControlCenter: React.FC = () => {
  const [nodes, setNodes] = useState<LDPNode[]>([]);
  const sendKillSwitch = async (nodeId: string) => {
    const confirm = window.confirm(`Revoke node ${nodeId}?`);
    if (confirm) {
      await fetch(`/api/v1/identity/revoke/${nodeId}`, { method: 'POST' });
    }
  };
  return (
    <div className="dashboard-container">
      <header>
        <h1>LDP Virtual Desktop - Network Overview</h1>
      </header>
      <div className="node-grid">
        {nodes.map(node => (
          <div key={node.id} className={`node-card ${node.status.toLowerCase()}`}>
            <h3>{node.id}</h3>
            <p>Status: {node.status}</p>
            <p>Speed: {node.throughput} MB/s</p>
            <button 
              className="kill-btn" 
              onClick={() => sendKillSwitch(node.id)}
              disabled={node.status === 'COMPROMISED'}
            >
              REVOKE ACCESS
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
export default LDPControlCenter;
