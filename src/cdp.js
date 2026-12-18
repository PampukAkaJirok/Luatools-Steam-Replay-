'use strict';

const CDP_HTTP = 'http://127.0.0.1:8080/json';

async function listTargets(timeoutMs = 3000) {
  const res = await fetch(CDP_HTTP, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`CDP /json -> HTTP ${res.status}`);
  return res.json();
}

async function isAvailable() {
  try {
    const targets = await listTargets();
    return Array.isArray(targets);
  } catch {
    return false;
  }
}

class Session {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    this.closed = false;
    this.ws = new WebSocket(this.wsUrl);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP websocket timeout')), 8000);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP websocket error')); }, { once: true });
    });

    this.ws.addEventListener('message', (ev) => this.#onMessage(ev.data));
    this.ws.addEventListener('close', () => this.#failAll(new Error('CDP socket closed')));
    this.ws.addEventListener('error', () => this.#failAll(new Error('CDP socket error')));
  }

  #onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString());
    } catch {
      return;
    }
    if (msg.id === undefined) return;

    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);

    if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
    else entry.resolve(msg.result);
  }

  #failAll(err) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  async send(method, params = {}, timeoutMs = 15000) {
    if (this.closed) throw new Error('CDP session closed');
    await this.connect();

    const id = ++this.nextId;
    const payload = JSON.stringify({ id, method, params });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });

      try {
        this.ws.send(payload);
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async evaluate(expression, timeoutMs = 20000) {
    const result = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      timeoutMs,
    );
    if (result.exceptionDetails) {
      const text =
        (result.exceptionDetails.exception &&
          (result.exceptionDetails.exception.description || result.exceptionDetails.exception.value)) ||
        result.exceptionDetails.text ||
        'evaluation failed';
      throw new Error(String(text));
    }
    return result.result ? result.result.value : undefined;
  }

  navigate(url) {
    return this.send('Page.navigate', { url });
  }

  close() {
    this.closed = true;
    this.#failAll(new Error('CDP session closed'));
    try {
      if (this.ws) this.ws.close();
    } catch {}
  }
}

function findTarget(targets, predicate) {
  return targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && predicate(t)) || null;
}

async function browserWsUrl(timeoutMs = 3000) {
  const res = await fetch(CDP_HTTP + '/version', { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`CDP /json/version -> HTTP ${res.status}`);
  const info = await res.json();
  return info.webSocketDebuggerUrl || null;
}

async function withBrowser(fn) {
  const wsUrl = await browserWsUrl();
  if (!wsUrl) throw new Error('CDP browser websocket not available');
  const session = new Session(wsUrl);
  try {
    return await fn(session);
  } finally {
    session.close();
  }
}

async function openTab(url) {
  return withBrowser(async (browser) => {
    let targetId;
    try {
      const created = await browser.send('Target.createTarget', { url }, 15000);
      targetId = created.targetId;
    } catch (err) {
      const created = await browser.send('Target.createTarget', { url: 'about:blank' }, 15000);
      targetId = created.targetId;
      const page = new Session(await tabWsUrl(targetId));
      try {
        await page.navigate(url);
      } finally {
        page.close();
      }
    }
    try {
      await browser.send('Target.activateTarget', { targetId });
    } catch {}
    return targetId;
  });
}

async function tabWsUrl(targetId) {
  const targets = await listTargets();
  const found = targets.find((t) => t.id === targetId);
  if (!found || !found.webSocketDebuggerUrl) throw new Error('target not found: ' + targetId);
  return found.webSocketDebuggerUrl;
}

function activateTab(targetId) {
  return withBrowser((browser) => browser.send('Target.activateTarget', { targetId }));
}

function closeTab(targetId) {
  return withBrowser((browser) => browser.send('Target.closeTarget', { targetId }));
}

module.exports = {
  listTargets,
  isAvailable,
  Session,
  findTarget,
  browserWsUrl,
  withBrowser,
  openTab,
  activateTab,
  closeTab,
  tabWsUrl,
  CDP_HTTP,
};
