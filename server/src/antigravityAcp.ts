import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { strictProfile } from './antigravityCli.ts';

export function acp(
  path: string,
  cwd: string,
  update: (data: any) => void,
  approve: (tool: any) => Promise<boolean>
) {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.GOOGLE_API_KEY;
  delete env.AGY_ADC_AUTH;
  const child = spawn(path, strictProfile(), { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  let seq = 0;
  let closed = false;
  function close(error = new Error('Antigravity stopped. Retry this turn.')) {
    if (closed) return;
    closed = true;
    for (const call of pending.values()) call.reject(error);
    pending.clear();
    child.kill();
  }
  child.on('error', close);
  child.stdin.on('error', close);
  child.on('close', () => close());
  function send(data: object) {
    if (!closed) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n');
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const { id, method, params, error, result } = JSON.parse(line);
      if (method === 'session/update') return update(params.update);
      if (method === 'session/request_permission') {
        const once = params.options?.find((o: any) => o.kind === 'allow_once');
        // ACP cancellation can abort sibling tools. Reject just this request when possible.
        const reject = params.options?.find((o: any) => o.kind === 'reject_once');
        const reply = (ok: boolean) =>
          send({
            id,
            result: {
              outcome:
                ok && once ? { outcome: 'selected', optionId: once.optionId }
                  : typeof reject?.optionId === 'string' && reject.optionId && reject.optionId !== once?.optionId
                  ? { outcome: 'selected', optionId: reject.optionId }
                  : { outcome: 'cancelled' },
            },
          });
        if (
          typeof once?.optionId !== 'string' ||
          !once.optionId ||
          typeof params.toolCall?.title !== 'string' ||
          !params.toolCall.title.trim()
        )
          return reply(false);
        void approve(params.toolCall).then(reply, () => reply(false));
        return;
      }
      if (method) {
        if (id !== undefined) send({ id, error: { code: -32601, message: 'Unsupported ACP request' } });
        return;
      }
      const call = pending.get(id);
      pending.delete(id);
      if (error)
        call?.reject(new Error(error.code === -32000 ? 'Run agy acp --login in Terminal.' : error.message));
      else call?.resolve(result);
    } catch {
      close(new Error('Invalid Antigravity response'));
    }
  });
  return {
    close,
    send,
    request(method: string, params: object) {
      return new Promise<any>((resolve, reject) => {
        if (closed) return reject(new Error('Antigravity disconnected'));
        const id = ++seq;
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });
    },
  };
}

export function acpServers(servers: Record<string, any>) {
  const pairs = (values: Record<string, string> = {}) =>
    Object.entries(values).map(([name, value]) => ({ name, value }));
  return Object.entries(servers).map(([name, s]) => {
    if (s.command) return { name, command: s.command, args: s.args ?? [], env: pairs(s.env) };
    if (s.type === 'http') return { name, type: 'http', url: s.url, headers: pairs(s.headers) };
    throw Error('Unsupported Antigravity MCP transport: ' + name);
  });
}
