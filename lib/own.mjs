// llm-key code --url: any openai-compatible endpoint in the place of quotum, a server at home or another provider. no sign-in, and quotum is not asked
const LEVELS = ['low', 'medium', 'high', 'max'];
const tokens = (text, from) => /^\d{1,9}$/.test(text) && +text >= from;

export async function endpoint(o, { env, version, fetch: request = globalThis.fetch }) {
  let url, base, list;
  try { url = new URL(o.url); } catch {}
  if (!/^https?:$/.test(url?.protocol)) return { bad: '--url takes an address like http://localhost:8000/v1' };
  if (url.username || url.password) return { bad: 'the key goes into a variable, name it with --key-env' };
  if (o.keyEnv !== undefined && !/^[A-Za-z_]\w*$/.test(o.keyEnv)) return { bad: '--key-env takes the name of a variable, not the key' };
  const key = o.keyEnv === undefined ? '' : (env[o.keyEnv] || '').trim();
  if (o.keyEnv && !key) return { bad: `${o.keyEnv} is empty · put the key there first` };
  if (o.window !== undefined && !tokens(o.window, 8192)) return { bad: '--window takes a number of tokens from 8192' };
  if (o.out !== undefined && !tokens(o.out, 256)) return { bad: '--out takes a number of tokens from 256' };
  if (o.effort !== undefined && !LEVELS.includes(o.effort)) return { bad: `--effort takes one of: ${LEVELS.join(', ')}` };
  base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  if (!o.model || !o.window) for (const at of /\/v\d+$/.test(base) ? [base] : [base, `${base}/v1`]) {
    try {
      const r = await request(`${at}/models`, { headers: { 'user-agent': `llm-key/${version}`, ...(key && { authorization: `Bearer ${key}` }) }, signal: AbortSignal.timeout(4000) });
      list = r.ok && (await r.json()).data?.filter((m) => typeof m?.id === 'string');
    } catch {}
    if (list) { base = at; break; }
  }
  if (!o.model && !list?.length) return { bad: `no answer from ${base} · start the server, or name --model and --window` };
  if (!o.model && list.length > 1) return { bad: `--model takes one of: ${list.slice(0, 12).map((m) => m.id).join(', ')}${list.length > 12 ? ' …' : ''}` };
  const id = o.model || list[0].id, said = list?.find((m) => m.id === id) || {}, window = +(o.window || said.context_length || said.max_model_len || said.context_window) || 65536;
  return { base, key, host: url.host, models: [{ id, label: id.split('/').at(-1).replace(/\.gguf$/i, '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 40) || 'model', window, out: +o.out || Math.min(8192, Math.floor(window / 4)), vision: !!o.pictures, ...(o.effort && { efforts: LEVELS }) }] };
}
