import { ERRORS } from './errors.mjs';
import { redact } from './key.mjs';
import { MODELS } from './models.mjs';
import { capTracker } from './cap.mjs';
import { completion } from './completion.mjs';
import { plainAnswer, receipt, receiptCard } from './look.mjs';

export async function swarm({ base, ids, question, maxTokens, key, timeoutMs, json, out, err, cap, models, live, screen }) {
  const tracker = capTracker({ cap, models, out: json ? err : out, err });
  const ask = async (id, i) => {
    const answer = await askOne(id);
    live?.done(i, !answer.error, answer.error ? `fail · ${answer.error}` : `${answer.ms} ms · ${answer.usage.completion_tokens ?? '?'} tokens`);
    return answer;
  };
  const askOne = async (id) => {
    const model = tracker.select(id);
    const name = MODELS.find((m) => m.id === model)?.name || model;
    const result = await completion({ base, model, question, maxTokens, key, timeoutMs });
    if (result.headers) tracker.observe(result.headers);
    if (result.error) return { model, name, error: result.error };
    try {
      const body = JSON.parse(result.text);
      const answer = body.choices?.[0]?.message?.content;
      if (typeof answer !== 'string' || !answer.trim()) throw new Error(ERRORS.invalidResponse);
      return { model, name, ms: result.ms, answer, usage: body.usage || {} };
    } catch { return { model, name, error: ERRORS.invalidResponse }; }
  };
  const answers = [];
  if (cap === undefined && !key.startsWith('qf_')) answers.push(...await Promise.all(ids.map(ask)));
  else for (const [i, id] of ids.entries()) answers.push(await ask(id, i));
  live?.stop();
  if (json) out(JSON.stringify(answers, (_key, value) => typeof value === 'string' ? redact(value, key) : value));
  else for (const answer of answers) {
    if (answer.error) out(`${answer.name}\nfail · ${answer.error}`);
    else out(`${answer.name} · ${answer.ms} ms · ${answer.usage.prompt_tokens ?? '?'}/${answer.usage.completion_tokens ?? '?'} tokens\n${screen?.on ? plainAnswer(answer.answer, screen.bold) : answer.answer}`);
  }
  if (live) {
    const r = receipt(answers, question);
    const card = receiptCard(live.look, r);
    err(card);
    await live.flourish(card, r);
  }
  return answers.some((answer) => !answer.error) ? 0 : 1;
}
