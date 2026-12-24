import { loadAgent, type Agent } from '@shield/engine';

/** The network trained by self-play (ml/), downloaded only when someone chooses this opponent. */
let agent: Agent | null = null;
let loading: Promise<void> | null = null;

export const trainedAgent = () => agent;

export function fetchAgent(): Promise<void> {
  loading ??= fetch(`${import.meta.env.BASE_URL}ai/agent.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((data) => void (agent = loadAgent(data)))
    .catch(() => void (loading = null));
  return loading;
}
