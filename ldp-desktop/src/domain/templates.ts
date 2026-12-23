import { addLink, addNode, createNode, defaultSchedule, emptyState, seedFile } from './engine';
import { ensureCommercialState } from './governance';
import type { SuiteState } from './types';

export interface UseCaseTemplate {
  id: string;
  title: string;
  sector: string;
  summary: string;
  flows: string[];
}

export const USE_CASES: UseCaseTemplate[] = [
  {
    id: 'bank-correspondent',
    title: 'Interbank network',
    sector: 'Banks',
    summary: 'Bank core, DMZ gateway, correspondent banks, legal archive, and DR site. Settlement files, statements, supervisory reports.',
    flows: [
      'End-of-day settlement from the core to correspondents',
      'Reports to the supervisory authority with four-eyes',
      'DR replica and legal archive with 10-year retention',
      'Store-and-forward if a correspondent is offline',
      'Kill switch on a compromised node and job quarantine'
    ]
  },
  {
    id: 'auto-dealer',
    title: 'Multinational dealer network',
    sector: 'Automotive',
    summary: 'OEM, regional hubs, dealers. Price lists, VINs, recall campaigns, parts catalogs, warranty claims.',
    flows: [
      'Price-list broadcast from OEM to hubs and fan-out to dealers',
      'Fan-in of warranty claims from dealers to headquarters',
      'Firmware and technical bulletin distribution',
      'Time window outside workshop hours',
      'Mandatory ghost on VIN and recall files'
    ]
  },
  {
    id: 'agency-branches',
    title: 'Agency and branch network',
    sector: 'Large agencies',
    summary: 'Headquarters, areas, branches. Contracts, identity documents, daily reports, circulars.',
    flows: [
      'Circulars from headquarters to branches',
      'End-of-day report collection',
      'Restricted document exchange with approval',
      'Legal hold on a branch under inspection',
      'Business-day calendar'
    ]
  },
  {
    id: 'custom',
    title: 'Free network',
    sector: 'Generic',
    summary: 'Two starter LDP nodes. The operator defines roles, links, policy, and jobs.',
    flows: ['Point-to-point transfer', 'Free scheduling', 'Ghost and encryption policy per node']
  }
];

function withAuditless(state: SuiteState): SuiteState {
  return { ...state, audit: [] };
}

export function applyTemplate(id: string): SuiteState {
  const state = id === 'bank-correspondent' ? bankNetwork()
    : id === 'auto-dealer' ? dealerNetwork()
    : id === 'agency-branches' ? agencyNetwork()
    : customNetwork();
  return ensureCommercialState(state);
}

function customNetwork(): SuiteState {
  let s = emptyState();
  s.networkName = 'LDP MFT network';
  s.useCaseId = 'custom';
  s = addNode(s, createNode({ id: '1', name: 'Node A', x: 140, y: 160, role: 'HEADQUARTERS', organization: 'Operator', site: 'Headquarters' }));
  s = addNode(s, createNode({ id: '2', name: 'Node B', x: 460, y: 220, role: 'BRANCH', organization: 'Operator', site: 'Branch' }));
  s = addLink(s, '1', '2');
  s = seedFile(s, '1', 'ldp-document.txt', '/outbox', 'payload-demo-node-a', 'Internal');
  s = seedFile(s, '2', 'branch-report.csv', '/outbox', 'branch,ok', 'Internal');
  return withAuditless({ ...s, audit: s.audit });
}

function bankNetwork(): SuiteState {
  let s = emptyState();
  s.networkName = 'LDP interbank network';
  s.useCaseId = 'bank-correspondent';
  const nodes = [
    createNode({ id: '1', name: 'Bank Alpha Core', x: 80, y: 80, role: 'BANK_CORE', organization: 'Bank Alpha', site: 'Milan', fourEyes: true, hsmBacked: true, retentionDays: 3650, ip: '10.10.1.10' }),
    createNode({ id: '2', name: 'DMZ Gateway Alpha', x: 340, y: 80, role: 'DMZ_GATEWAY', organization: 'Bank Alpha', site: 'DMZ Milan', fourEyes: true, hsmBacked: true, ip: '10.10.1.1' }),
    createNode({ id: '3', name: 'Bank Beta', x: 620, y: 40, role: 'BANK_CORRESPONDENT', organization: 'Bank Beta', site: 'Frankfurt', fourEyes: true, retentionDays: 3650, ip: '10.20.1.10' }),
    createNode({ id: '4', name: 'Bank Gamma', x: 620, y: 200, role: 'BANK_CORRESPONDENT', organization: 'Bank Gamma', site: 'Paris', fourEyes: true, retentionDays: 3650, ip: '10.30.1.10' }),
    createNode({ id: '5', name: 'Legal archive', x: 80, y: 280, role: 'ARCHIVE', organization: 'Bank Alpha', site: 'Digital vault', retentionDays: 3650, legalHold: true, ip: '10.10.1.50' }),
    createNode({ id: '6', name: 'DR site', x: 340, y: 280, role: 'DR_SITE', organization: 'Bank Alpha', site: 'DR Rome', ip: '10.10.2.10' }),
    createNode({ id: '7', name: 'Regulator', x: 620, y: 340, role: 'REGULATOR', organization: 'Authority', site: 'Reports', fourEyes: true, ip: '10.90.1.10' })
  ];
  for (const n of nodes) s = addNode(s, n);
  s = addLink(s, '1', '2', { classificationMax: 'Secret', maxFileMb: 1024 });
  s = addLink(s, '2', '3', { classificationMax: 'Restricted', viaGatewayId: '2' });
  s = addLink(s, '2', '4', { classificationMax: 'Restricted', viaGatewayId: '2' });
  s = addLink(s, '1', '5', { classificationMax: 'Secret' });
  s = addLink(s, '1', '6', { classificationMax: 'Secret' });
  s = addLink(s, '2', '7', { classificationMax: 'Restricted', viaGatewayId: '2' });
  s = seedFile(s, '1', 'settlement-eod-20261223.xml', '/outbox', '<settlement bank="ALPHA"/>', 'Restricted');
  s = seedFile(s, '1', 'statement-beta.sta', '/outbox', 'MT940-BETA', 'Confidential');
  s = seedFile(s, '1', 'regulator-report.xml', '/outbox', '<report/>', 'Secret');
  s = seedFile(s, '3', 'ack-beta.txt', '/inbox', 'ACK', 'Internal');
  return { ...s, audit: [] };
}

function dealerNetwork(): SuiteState {
  let s = emptyState();
  s.networkName = 'OEM dealer network';
  s.useCaseId = 'auto-dealer';
  const nodes = [
    createNode({ id: '1', name: 'OEM Headquarters', x: 80, y: 60, role: 'HEADQUARTERS', organization: 'OEM Auto', site: 'HQ', fourEyes: true, ip: '10.1.0.10' }),
    createNode({ id: '2', name: 'North Hub', x: 320, y: 40, role: 'REGIONAL_HUB', organization: 'OEM Auto', site: 'Milan', ip: '10.1.1.10' }),
    createNode({ id: '3', name: 'South Hub', x: 320, y: 220, role: 'REGIONAL_HUB', organization: 'OEM Auto', site: 'Naples', ip: '10.1.2.10' }),
    createNode({ id: '4', name: 'Dealer Milan Center', x: 580, y: 20, role: 'DEALER', organization: 'Dealer MI', site: 'Milan', ip: '10.1.1.21' }),
    createNode({ id: '5', name: 'Dealer Turin', x: 580, y: 120, role: 'DEALER', organization: 'Dealer TO', site: 'Turin', ip: '10.1.1.22' }),
    createNode({ id: '6', name: 'Dealer Naples', x: 580, y: 220, role: 'DEALER', organization: 'Dealer NA', site: 'Naples', ip: '10.1.2.21' }),
    createNode({ id: '7', name: 'Dealer Bari', x: 580, y: 320, role: 'DEALER', organization: 'Dealer BA', site: 'Bari', ip: '10.1.2.22' }),
    createNode({ id: '8', name: 'Warranty archive', x: 80, y: 260, role: 'ARCHIVE', organization: 'OEM Auto', site: 'Warranty vault', retentionDays: 2555, ip: '10.1.0.50' })
  ];
  for (const n of nodes) s = addNode(s, n);
  s = addLink(s, '1', '2');
  s = addLink(s, '1', '3');
  s = addLink(s, '2', '4');
  s = addLink(s, '2', '5');
  s = addLink(s, '3', '6');
  s = addLink(s, '3', '7');
  s = addLink(s, '1', '8');
  s = seedFile(s, '1', 'price-list-2027.csv', '/outbox', 'sku,price\nA1,100', 'Internal');
  s = seedFile(s, '1', 'recall-campaign-R12.xml', '/outbox', '<recall id="R12"/>', 'Restricted');
  s = seedFile(s, '1', 'parts-catalog.zip', '/outbox', 'ZIPDATA', 'Internal');
  s = seedFile(s, '4', 'warranty-claim-MI-1001.xml', '/outbox', '<claim vin="VINMI"/>', 'Confidential');
  s = seedFile(s, '6', 'warranty-claim-NA-2044.xml', '/outbox', '<claim vin="VINNA"/>', 'Confidential');
  return { ...s, audit: [] };
}

function agencyNetwork(): SuiteState {
  let s = emptyState();
  s.networkName = 'Agency and branch network';
  s.useCaseId = 'agency-branches';
  const nodes = [
    createNode({ id: '1', name: 'Headquarters', x: 80, y: 80, role: 'HEADQUARTERS', organization: 'National Agency', site: 'Rome', fourEyes: true, ip: '10.5.0.10' }),
    createNode({ id: '2', name: 'North Area', x: 320, y: 40, role: 'REGIONAL_HUB', organization: 'National Agency', site: 'Milan', ip: '10.5.1.10' }),
    createNode({ id: '3', name: 'Central Area', x: 320, y: 200, role: 'REGIONAL_HUB', organization: 'National Agency', site: 'Rome', ip: '10.5.2.10' }),
    createNode({ id: '4', name: 'Milan Duomo Branch', x: 580, y: 20, role: 'BRANCH', organization: 'National Agency', site: 'Milan', ip: '10.5.1.21' }),
    createNode({ id: '5', name: 'Turin Branch', x: 580, y: 120, role: 'BRANCH', organization: 'National Agency', site: 'Turin', ip: '10.5.1.22' }),
    createNode({ id: '6', name: 'Rome EUR Branch', x: 580, y: 220, role: 'BRANCH', organization: 'National Agency', site: 'Rome', ip: '10.5.2.21' }),
    createNode({ id: '7', name: 'Contract archive', x: 80, y: 280, role: 'ARCHIVE', organization: 'National Agency', site: 'Records', retentionDays: 3650, ip: '10.5.0.50' })
  ];
  for (const n of nodes) s = addNode(s, n);
  s = addLink(s, '1', '2');
  s = addLink(s, '1', '3');
  s = addLink(s, '2', '4');
  s = addLink(s, '2', '5');
  s = addLink(s, '3', '6');
  s = addLink(s, '1', '7');
  s = seedFile(s, '1', 'circular-2026-12.pdf', '/outbox', 'CIRCULAR', 'Internal');
  s = seedFile(s, '4', 'cash-close-MI.csv', '/outbox', 'cash,1200', 'Confidential');
  s = seedFile(s, '6', 'customer-contract-8891.pdf', '/outbox', 'CONTRACT', 'Restricted');
  return { ...s, audit: [] };
}

export function sampleJobsFor(useCaseId: string) {
  if (useCaseId === 'bank-correspondent') {
    return [
      {
        name: 'EOD settlement to Beta and Gamma',
        fromNode: '1',
        toNodes: ['3', '4'],
        files: ['/outbox/settlement-eod-20261223.xml'],
        pattern: 'FAN_OUT' as const,
        classification: 'Restricted' as const,
        legalBasis: 'Interbank settlement obligation',
        schedule: { ...defaultSchedule('END_OF_DAY') }
      },
      {
        name: 'Supervisory report',
        fromNode: '1',
        toNodes: ['7'],
        files: ['/outbox/regulator-report.xml'],
        pattern: 'STORE_AND_FORWARD' as const,
        classification: 'Secret' as const,
        legalBasis: 'Reporting obligation to the authority',
        schedule: { ...defaultSchedule('BUSINESS_DAYS') }
      }
    ];
  }
  if (useCaseId === 'auto-dealer') {
    return [
      {
        name: '2027 price-list distribution',
        fromNode: '1',
        toNodes: ['4', '5', '6', '7'],
        files: ['/outbox/price-list-2027.csv'],
        pattern: 'BROADCAST_HUB' as const,
        classification: 'Internal' as const,
        legalBasis: 'Dealership contract',
        schedule: { ...defaultSchedule('DAILY') }
      },
      {
        name: 'Recall campaign R12',
        fromNode: '1',
        toNodes: ['4', '5', '6', '7'],
        files: ['/outbox/recall-campaign-R12.xml'],
        pattern: 'FAN_OUT' as const,
        classification: 'Restricted' as const,
        legalBasis: 'Product safety obligation',
        schedule: { ...defaultSchedule('IMMEDIATE') }
      }
    ];
  }
  if (useCaseId === 'agency-branches') {
    return [
      {
        name: 'Headquarters circular',
        fromNode: '1',
        toNodes: ['4', '5', '6'],
        files: ['/outbox/circular-2026-12.pdf'],
        pattern: 'FAN_OUT' as const,
        classification: 'Internal' as const,
        legalBasis: 'Internal communication',
        schedule: { ...defaultSchedule('BUSINESS_DAYS') }
      }
    ];
  }
  return [
    {
      name: 'Demo transfer',
      fromNode: '1',
      toNodes: ['2'],
      files: ['/outbox/ldp-document.txt'],
      pattern: 'POINT_TO_POINT' as const,
      classification: 'Internal' as const,
      legalBasis: 'Operational test',
      schedule: { ...defaultSchedule('IMMEDIATE') }
    }
  ];
}
