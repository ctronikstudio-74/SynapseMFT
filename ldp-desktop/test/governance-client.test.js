const test = require('node:test');
const assert = require('node:assert/strict');
const { governanceHeaders, firewallPolicyRequest } = require('../src/governance-client');

test('governance requests carry the api key header', () => {
  const headers = governanceHeaders('dev-change-me');
  assert.equal(headers['X-Synapse-Key'], 'dev-change-me');
  assert.equal(headers['Content-Type'], 'application/json');
});

test('firewall policy request names peers for the governance builder', () => {
  const body = firewallPolicyRequest(
    [{ nodeId: 'branch-a', ipAddress: '10.1.2.3', port: 9000 }],
    'C:\\Program Files\\Synapse\\ldp-agent.exe'
  );
  assert.equal(body.apiPort, 5000);
  assert.equal(body.defaultBlock, false);
  assert.equal(body.peers[0].nodeId, 'branch-a');
  assert.equal(body.agentProgramPath, 'C:\\Program Files\\Synapse\\ldp-agent.exe');
});
