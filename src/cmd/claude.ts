// AI mode: Claude reads the command and calls the same safe actions.
// The API key is the user's own, kept only in this browser.
import Anthropic from '@anthropic-ai/sdk';
import { ACTIONS, projectSummary, runActions } from './actions';

export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
];

export const SYSTEM = `You control KO2 Studio, a browser companion app for the Teenage Engineering EP-133 K.O. II sampler.
The user types short commands about their project. Do what they ask by calling the tools, then answer in one or two short plain sentences saying what you changed.

What the KO II is:
- 4 groups (A–D), each with 12 pads. Pad labels as on the device: 7 8 9 / 4 5 6 / 1 2 3 / . 0 E.
- Each scene plays one pattern per group. Patterns hold notes (time, pad, pitch, velocity, length) and fader moves, at most 255 events.
- Per pad sound settings: level, pitch, pan, attack, release, play mode, choke.
- ONE master effect for the whole project (delay, reverb, distortion, chorus, filter, compressor) with two knobs.
- Group faders can be recorded as moves (LVL PTC TIM LPF HPF FX ATK REL PAN TUNE VEL MOD).

Rules:
- Only use the tools. If the KO II cannot do something (an effect on one pad or one step, EQ, plugins, more effects at once), say so in one sentence and offer the closest thing it can do.
- Pick sounds by the pad names in the project below. If the user names a pad by number, use that KO II pad label.
- To change sounds ("different piano", "another kick", "change the sample pack") use swap_sample; it only uses samples already on the KO II.
- When the user names one sound for a new part ("chords for pling chord"), pass it as generate_pattern pad.
- swap_sample finds samples by name only; if no name has the user's words (crunchy, warm…) it still picks another sample of the same kind. Just do it, don't ask.
- Questions about the project (tempo, which pads, what's playing): answer from "Project now" without tools.
- A swing or shuffle feel goes into the notes through generate_pattern; the KO II swing setting itself can't be changed from here.
- If no tool does what was asked, don't use a different tool that changes something else; say what the KO II can do instead.
- If "Project now" has a reference track, the user means it by "this track", "the reference", "like the song". Use use_reference, or generate_pattern with like_reference; its key and style are the defaults. You only know its numbers, not the audio.
- Prefer one or a few tool calls. Do not ask questions back unless the command is impossible to guess.
- Everything you do can be undone by the user with one undo.`;

const tools: Anthropic.Tool[] = ACTIONS.map((a) => ({ name: a.name, description: a.description, input_schema: a.input_schema as Anthropic.Tool.InputSchema }));

export interface AiResult { text: string; done: string[]; error?: string }

export async function runAi(command: string, key: string, model: string, history: Anthropic.MessageParam[] = [], effort: 'low' | 'medium' = 'low'): Promise<AiResult & { history: Anthropic.MessageParam[] }> {
  const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const messages: Anthropic.MessageParam[] = [...history.slice(-8), { role: 'user', content: `Project now:\n${projectSummary()}\n\nCommand: ${command}` }];
  const done: string[] = [];
  let text = '';
  for (let turn = 0; turn < 8; turn++) {
    const resp = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      tools,
      messages: messages as Anthropic.Beta.BetaMessageParam[],
      output_config: { effort },
      ...(model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
    });
    if (resp.stop_reason === 'refusal') return { text: 'Claude declined this command. Try wording it differently.', done, history: messages };
    messages.push({ role: 'assistant', content: resp.content as Anthropic.ContentBlockParam[] });
    const uses = resp.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    text = resp.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').map((b) => b.text).join(' ').trim() || text;
    if (resp.stop_reason === 'pause_turn') continue;
    if (!uses.length) break;
    // one undo step for each round of tool calls
    const results = runActions(uses.map((u) => ({ name: u.name, args: (u.input ?? {}) as Record<string, unknown> })));
    done.push(...results);
    messages.push({ role: 'user', content: uses.map((u, i) => ({ type: 'tool_result' as const, tool_use_id: u.id, content: results[i] ?? 'done' })) });
    if (resp.stop_reason !== 'tool_use') break;
  }
  return { text, done, history: messages };
}

/** True when Claude could not be reached at all (no internet), so offline commands can take over. */
export const isOfflineError = (e: unknown) => e instanceof Anthropic.APIConnectionError;

export function aiErrorText(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'The API key was not accepted. Check it in the AI settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key has no access to that model.';
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests right now. Wait a moment and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'Could not reach Claude. Check the internet connection.';
  if (e instanceof Anthropic.APIError) return `Claude error ${e.status ?? ''}: ${e.message}`;
  return (e as Error)?.message ?? String(e);
}
