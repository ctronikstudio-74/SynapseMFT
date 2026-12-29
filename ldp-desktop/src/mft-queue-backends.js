const fs = require('fs');
const path = require('path');

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

class ProprietaryQueue {
  constructor(root) {
    this.root = root;
    for (const q of ['in', 'out', 'dead']) ensureDir(path.join(root, q));
  }
  enqueue(queue, message) {
    const file = path.join(this.root, queue, `${message.id}.json`);
    fs.writeFileSync(file, JSON.stringify(message, null, 2));
    return message;
  }
  list(queue) {
    const dir = path.join(this.root, queue);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
  ack(queue, id) {
    const file = path.join(this.root, queue, `${id}.json`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  depths() {
    return { inbound: this.list('in').length, outbound: this.list('out').length, dead: this.list('dead').length };
  }
}

async function rabbitPublish(url, queue, message) {
  let amqp;
  try { amqp = require('amqplib'); } catch { throw new Error('amqplib module missing'); }
  const conn = await amqp.connect(url);
  const ch = await conn.createChannel();
  await ch.assertQueue(queue, { durable: true });
  ch.sendToQueue(queue, Buffer.from(JSON.stringify(message)), { persistent: true, contentType: 'application/json' });
  await ch.close();
  await conn.close();
}

async function rabbitDrain(url, queue, limit = 20) {
  let amqp;
  try { amqp = require('amqplib'); } catch { throw new Error('amqplib module missing'); }
  const conn = await amqp.connect(url);
  const ch = await conn.createChannel();
  await ch.assertQueue(queue, { durable: true });
  const out = [];
  for (let i = 0; i < limit; i++) {
    const msg = await ch.get(queue, { noAck: false });
    if (!msg) break;
    out.push(JSON.parse(msg.content.toString('utf8')));
    ch.ack(msg);
  }
  await ch.close();
  await conn.close();
  return out;
}

async function kafkaPublish(brokers, topic, message) {
  let Kafka;
  try { ({ Kafka } = require('kafkajs')); } catch { throw new Error('kafkajs module missing'); }
  const kafka = new Kafka({ clientId: 'synapsemft', brokers: brokers.split(',').map(s => s.trim()) });
  const producer = kafka.producer();
  await producer.connect();
  await producer.send({ topic, messages: [{ key: message.jobId, value: JSON.stringify(message) }] });
  await producer.disconnect();
}

async function kafkaDrain(brokers, topic, limit = 20) {
  let Kafka;
  try { ({ Kafka } = require('kafkajs')); } catch { throw new Error('kafkajs module missing'); }
  const kafka = new Kafka({ clientId: 'synapsemft', brokers: brokers.split(',').map(s => s.trim()) });
  const consumer = kafka.consumer({ groupId: 'synapsemft-orchestrator' });
  await consumer.connect();
  await consumer.subscribe({ topic, fromBeginning: true });
  const out = [];
  let settle;
  const done = new Promise(resolve => { settle = resolve; });
  const timer = setTimeout(() => settle(), 2000);
  await consumer.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      out.push(JSON.parse(message.value.toString('utf8')));
      if (out.length >= limit) {
        clearTimeout(timer);
        settle();
      }
    }
  });
  await done;
  await consumer.disconnect();
  return out;
}

async function mqPublish(cfg, queue, message) {
  if (!cfg.mqUrl) throw new Error('IBM MQ REST URL missing');
  const qmgr = cfg.mqQueueManager || 'QM1';
  const url = `${cfg.mqUrl.replace(/\/$/, '')}/ibmmq/rest/v2/messaging/qmgr/${encodeURIComponent(qmgr)}/queue/${encodeURIComponent(queue)}/message`;
  const headers = { 'Content-Type': 'application/json', 'ibm-mq-rest-csrf-token': 'synapsemft' };
  if (cfg.mqUser) headers.Authorization = 'Basic ' + Buffer.from(`${cfg.mqUser}:${cfg.mqPassword || ''}`).toString('base64');
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message) });
  if (!response.ok) throw new Error(`IBM MQ REST ${response.status}`);
}

async function mqGet(cfg, queue) {
  const qmgr = cfg.mqQueueManager || 'QM1';
  const url = `${cfg.mqUrl.replace(/\/$/, '')}/ibmmq/rest/v2/messaging/qmgr/${encodeURIComponent(qmgr)}/queue/${encodeURIComponent(queue)}/message`;
  const headers = { 'ibm-mq-rest-csrf-token': 'synapsemft' };
  if (cfg.mqUser) headers.Authorization = 'Basic ' + Buffer.from(`${cfg.mqUser}:${cfg.mqPassword || ''}`).toString('base64');
  const response = await fetch(url, { method: 'DELETE', headers });
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`IBM MQ REST ${response.status}`);
  return response.json();
}

module.exports = { ProprietaryQueue, rabbitPublish, rabbitDrain, kafkaPublish, kafkaDrain, mqPublish, mqGet };
