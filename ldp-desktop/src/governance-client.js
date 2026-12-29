function governanceHeaders(apiKey) {
  return {
    'Content-Type': 'application/json',
    'X-Synapse-Key': apiKey
  };
}

function firewallPolicyRequest(peers, agentProgramPath) {
  return {
    agentProgramPath: agentProgramPath || '',
    dataPort: 9000,
    apiPort: 5000,
    apiHost: '127.0.0.1',
    managementCidr: '10.0.0.0/8',
    defaultBlock: false,
    peers: peers.map((peer) => ({
      nodeId: peer.nodeId,
      ipAddress: peer.ipAddress,
      port: peer.port
    }))
  };
}

module.exports = { governanceHeaders, firewallPolicyRequest };
