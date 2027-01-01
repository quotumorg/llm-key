import { randomUUID } from 'node:crypto';
import { VERSION } from './main.mjs';
import { spawnSync } from 'node:child_process';
import { ERRORS } from './errors.mjs';

export async function completion({ base, model, question, maxTokens, key, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'user-agent': `llm-key/${VERSION}`, 'idempotency-key': randomUUID() },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: question }], max_tokens: maxTokens }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) return { error: String(response.status), headers: response.headers };
    return { text, headers: response.headers, ms: Date.now() - start };
  } catch {
    return { error: controller.signal.aborted ? ERRORS.timeout : ERRORS.connection };
  } finally { clearTimeout(timer); }
}

export const opener = (env, io) => io.open || ((uri) => {
  const platform = io.platform || process.platform, bin = platform === 'darwin' ? 'open' : platform === 'linux' ? 'xdg-open' : null;
  const result = bin ? spawnSync(bin, [uri], { env, stdio: 'ignore' }) : null;
  return !!result && !result.error && result.status === 0;
});

export const whyNoLogin = (error) => error === ERRORS.loginUnavailable ? `${error} · device login is not live yet · use: llm-key free` :
  error === ERRORS.freeJoinDiscord ? `${error} · join the quotum discord at https://quotum.org/discord, then run llm-key login again` :
  error === ERRORS.freeGuildUnavailable ? `${error} · could not check discord membership right now · try again in a minute` : error;

export async function login({ base, now, sleep, open, out, err, timeoutMs = 60000 }) {
  const url = `${base}/free/device`;
  let deadline;
  try {
    const start = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if (start.status === 404) return { error: ERRORS.loginUnavailable };
    if (start.status !== 200) return { error: ERRORS.loginFailed };
    const device = await start.json();
    const { device_code, user_code, expires_in, interval } = device;
    const uri = device.verification_uri_complete || device.verification_uri;
    if (device.error || typeof device_code !== 'string' || !device_code ||
        typeof user_code !== 'string' || !user_code || typeof uri !== 'string' || !/^https?:\/\//i.test(uri) ||
        !Number.isSafeInteger(interval) || interval <= 0 ||
        !Number.isSafeInteger(expires_in) || expires_in <= 0) return { error: ERRORS.loginFailed };
    deadline = now() + expires_in * 1000;
    let delay = interval * 1000;
    out(`${user_code} · ${uri}\nopen the link, sign in and approve this code · this terminal waits and saves the key · the code works for ${Math.max(1, Math.round(expires_in / 60))} min`);
    if (open) {
      try {
        if (await open(uri) === false) err(ERRORS.browserOpenFailed);
      } catch { err(ERRORS.browserOpenFailed); }
    }
    while (now() < deadline) {
      await sleep(Math.min(delay, deadline - now()));
      const remaining = deadline - now();
      if (remaining <= 0) break;
      let response, data;
      try {
        response = await fetch(`${url}/token`, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ device_code }),
        });
        if (response.status === 403 || response.status === 503) {
          const guild = await response.json().then((d) => d?.error?.code, () => null);
          if (guild === ERRORS.freeJoinDiscord || guild === ERRORS.freeGuildUnavailable) return { error: guild };
        }
        if (response.status === 429 || response.status >= 500) { delay += 5000; continue; }
        if (response.status !== 200 && response.status !== 400) return { error: ERRORS.loginFailed };
        data = await response.json();
      } catch { delay += 5000; continue; }
      if (now() >= deadline) break;
      if (response.status === 200) {
        const { key, expires, models } = data;
        const expiry = new Date(typeof expires === 'number' && expires < 1e12 ? expires * 1000 : expires);
        if (data.error || typeof key !== 'string' || !/^qf_[A-Za-z0-9_-]{8,}$/.test(key) || !expires ||
            !Number.isFinite(expiry.getTime()) || !Array.isArray(models)) return { error: ERRORS.loginFailed };
        return { key, expiry, count: models.length };
      }
      const code = data.error?.code;
      if (code === 'expired-token') break;
      if (code === 'slow-down') delay += 5000;
      else if (code !== 'authorization-pending') return { error: ERRORS.loginFailed };
    }
    return { error: ERRORS.loginExpired };
  } catch {
    return { error: now() >= deadline ? ERRORS.loginExpired : ERRORS.loginFailed };
  }
}
