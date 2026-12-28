import { randomUUID } from 'node:crypto';

const DEMO_AGENTS = [
  {
    id: 'demo-ops',
    name: 'Ops Assistant',
    title: 'Operations copilot',
    description: 'Triages requests, prepares checklists, and keeps an eye on routine work.',
    provider: 'openbot',
    model: 'demo-fast',
    reasoningEffort: 'medium',
    localScripts: true,
  },
  {
    id: 'demo-research',
    name: 'Research Scout',
    title: 'Research & summaries',
    description: 'Collects sources, compares options, and writes concise briefs.',
    provider: 'openbot',
    model: 'demo-deep',
    reasoningEffort: 'high',
    localScripts: true,
  },
];

function demoAnswer(agentName, text) {
  const summary = text.length > 140 ? `${text.slice(0, 140)}…` : text;
  return [
    `**${agentName} (demo mode)**`,
    '',
    `I received your task: "${summary}"`,
    '',
    'This response is simulated so you can explore the dashboard without a running OpenBot instance. ' +
      'Set `DEMO_MODE=false` and configure the OpenBot automation credentials to control real agents.',
  ].join('\n');
}

/**
 * In-memory stand-in for OpenBotClient. Deliveries advance based on elapsed
 * time (queued → running → completed), so no timers are left behind.
 */
export class MockOpenBotClient {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.agents = DEMO_AGENTS.map((agent) => ({ ...agent }));
    /** @type {Map<string, any>} */ this.deliveries = new Map();
    /** @type {Map<string, number>} */ this.contextClearedAt = new Map();
  }

  async isConfigured() {
    return true;
  }

  async listAgents() {
    return this.agents.map((agent) => ({ ...agent }));
  }

  async sendMessage(agentId, text) {
    const agent = this.agents.find((item) => item.id === agentId);
    if (!agent) {
      const error = new Error(`Agent ${agentId} was not found.`);
      error.status = 404;
      throw error;
    }
    const id = `demo-${randomUUID()}`;
    const createdAt = this.now();
    this.deliveries.set(id, {
      id,
      agentId,
      agentName: agent.name,
      text,
      status: 'queued',
      createdAt,
    });
    return {
      messageId: `msg-${randomUUID()}`,
      delivery: { id, recipientAgentId: agentId, status: 'queued' },
    };
  }

  async getDelivery(agentId, deliveryId) {
    const record = this.deliveries.get(deliveryId);
    if (!record || record.agentId !== agentId) {
      const error = new Error('Delivery not found.');
      error.status = 404;
      throw error;
    }
    const elapsed = this.now() - record.createdAt;
    if (elapsed < 1200) return { id: record.id, status: 'queued' };
    if (elapsed < 3000) return { id: record.id, status: 'running' };
    return {
      id: record.id,
      status: 'completed',
      answer: demoAnswer(record.agentName, record.text),
    };
  }

  async getPending() {
    return { prompts: [], approvals: [], browserTakeovers: [] };
  }

  async clearContext(agentId) {
    this.contextClearedAt.set(agentId, this.now());
    return { ok: true };
  }
}
