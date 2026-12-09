// Other AI providers for the ask window. They all speak the OpenAI-style chat API with tools,
// so one small loop covers them. Keys are the user's own, kept only in this browser and sent
// only to the provider they pick. Claude keeps its own path in claude.ts.
import { ACTIONS, projectSummary, runActions } from './actions';
import { SYSTEM } from './claude';

export interface Provider { id: string; name: string; base: string; model: string; keyUrl: string; note?: string; noKey?: boolean }

/** model is only a starting suggestion: "load models" asks the provider for its real list. */
export const PROVIDERS: Provider[] = [
  { id: 'anthropic', name: 'Anthropic · Claude', base: '', model: 'claude-opus-5-5', keyUrl: 'https://console.anthropic.com' },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4.1', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { id: 'qwen', name: 'Qwen · Alibaba Cloud', base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', keyUrl: 'https://modelstudio.console.alibabacloud.com' },
  { id: 'kimi', name: 'Kimi · Moonshot', base: 'https://api.moonshot.ai/v1', model: 'kimi-k2-0905-preview', keyUrl: 'https://platform.moonshot.ai/console/api-keys' },
  { id: 'glm', name: 'GLM · Z.ai (Zhipu)', base: 'https://api.z.ai/api/paas/v4', model: 'glm-4.6', keyUrl: 'https://z.ai/manage-apikey/apikey-list' },
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', model: 'mistral-medium-latest', keyUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'groq', name: 'Groq (fast open models)', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys' },
  { id: 'openrouter', name: 'OpenRouter (hundreds of models, one key)', base: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1', keyUrl: 'https://openrouter.ai/keys' },
  { id: 'custom', name: 'Custom / local (Ollama, LM Studio…)', base: 'http://localhost:11434/v1', model: 'qwen2.5:14b', keyUrl: '', noKey: true, note: 'Any OpenAI-compatible server. Ollama needs OLLAMA_ORIGINS=* so the browser may call it. The model must support tool calls.' },
];
/** Old defaults that read unusual asks badly; a saved one is moved to the new default. */
export const OLD_DEFAULTS = ['gpt-4.1-mini', 'openai/gpt-4.1-mini'];
export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

/** OpenAI-style tools. OpenAI gets the exact fields; other providers (Gemini and some others) reject anyOf,
 * so for them mixed pad fields become plain strings ("7, 8" works too). */
function clean(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(clean);
  if (!schema || typeof schema !== 'object') return schema;
  const o = schema as Record<string, unknown>;
  if (Array.isArray(o.anyOf)) return { type: 'string', ...(o.description ? { description: `${o.description} Several: comma separated.` } : {}) };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = clean(v);
  return out;
}
export const exactSchemas = (p: Provider) => p.id === 'openai';
export const tools = (p: Provider) => ACTIONS.map((a) => ({ type: 'function', function: { name: a.name, description: a.description, parameters: exactSchemas(p) ? a.input_schema : clean(a.input_schema) } }));

type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]; tool_call_id?: string };

export class ProviderError extends Error { constructor(msg: string, public status?: number, public offline = false) { super(msg); } }

async function post(base: string, key: string, path: string, body?: unknown) {
  let r: Response;
  try {
    r = await fetch(base.replace(/\/+$/, '') + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(base.includes('openrouter.ai') ? { 'X-Title': 'KO2 Studio' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ProviderError('Could not reach the provider. Check the internet connection. Some providers also block calls straight from a web page; OpenRouter works from the browser and has their models too.', undefined, true);
  }
  const txt = await r.text();
  let j: Record<string, unknown> = {};
  try { j = JSON.parse(txt); } catch { /* */ }
  if (!r.ok) {
    const m = ((j.error as Record<string, unknown>)?.message as string) ?? (Array.isArray(j) ? (j[0] as Record<string, Record<string, string>>)?.error?.message : '') ?? txt.slice(0, 160);
    if (r.status === 401 || r.status === 403) throw new ProviderError('The API key was not accepted (or has no access to this model). Check it in the AI settings.', r.status);
    if (r.status === 429) throw new ProviderError('Too many requests or no credit left on this key. Wait a moment or check your account.', r.status);
    if (r.status === 404) throw new ProviderError(`Model or address not found. Use "load models" to pick a model this key can use. (${m || r.status})`, r.status);
    throw new ProviderError(`Provider error ${r.status}: ${m || 'unknown'}`, r.status);
  }
  return j;
}

/** The provider's own model list, so nobody has to guess model names. */
export async function listModels(p: Provider, key: string, base?: string): Promise<string[]> {
  const j = await post(base || p.base, key, '/models');
  const data = (j.data ?? j.models ?? []) as { id?: string; name?: string }[];
  return data.map((m) => (m.id ?? m.name ?? '').replace(/^models\//, '')).filter(Boolean).sort();
}

export async function runOpenAiCompat(p: Provider, command: string, key: string, model: string, history: Msg[] = [], base?: string) {
  const messages: Msg[] = [{ role: 'system', content: SYSTEM }, ...history.slice(-8), { role: 'user', content: `Project now:\n${projectSummary()}\n\nCommand: ${command}` }];
  const done: string[] = [];
  let text = '';
  for (let turn = 0; turn < 8; turn++) {
    const j = await post(base || p.base, key, '/chat/completions', { model, messages, tools: tools(p), tool_choice: 'auto', ...(p.id === 'openai' ? { max_completion_tokens: 4000 } : { max_tokens: 4000 }) });
    const msg = ((j.choices as { message: Msg; finish_reason?: string }[])?.[0]?.message) ?? { role: 'assistant', content: '' };
    const calls = msg.tool_calls ?? [];
    if (msg.content) text = String(msg.content).trim();
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) break;
    const parsed = calls.map((c) => { let args: Record<string, unknown> = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* */ } return { name: c.function.name, args }; });
    // one undo step for each round of tool calls
    const results = runActions(parsed);
    done.push(...results);
    calls.forEach((c, i) => messages.push({ role: 'tool', tool_call_id: c.id, content: results[i] ?? 'done' }));
  }
  return { text, done, history: messages.slice(1) };
}
