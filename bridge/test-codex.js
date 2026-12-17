'use strict';
const fs = require('node:fs');
const session = '00000000-0000-4000-8000-000000000001';
const next = '00000000-0000-4000-8000-000000000002';

// Run the real stdio transport against a deterministic app-server, with no account or model.
function fake() {
  const { session: first, next } = JSON.parse(process.env.TEST_IDS);
  const profile = require('node:path').basename(process.env.CODEX_HOME);
  const work = profile === 'work';
  let signedIn = profile !== 'new-profile';
  const session = work ? first.slice(0, -1) + '3' : first;
  const window = { usedPercent: work ? 73 : 25, resetsAt: 2100000000, windowDurationMins: 10080 };
  const threads = [{ id: session, name: 'Existing', model: 'gpt-a', reasoningEffort: 'low', updatedAt: Date.now() / 1000, cwd: 'work' }];
  if (process.env.TEST_REVIEW) {
    threads[0].source = 'vscode';
    threads[0].cwd = 'C:/repo/.claude/worktrees/project';
    threads[0].name = 'Review my code';
    const job = { ...threads[0], id: next, name: 'Automated task', source: 'exec' };
    threads.push(job, { ...job, id: next.slice(0, -1) + '4', cwd: 'D:\\repo\\.claude\\worktrees\\job\\sub' },
      { ...job, id: next.slice(0, -1) + '5', cwd: 'D:\\repo' });
  }
  const history = new Map();
  const desktopQueue = [{ id: 'desktop', clientUserMessageId: 'other' }];
  let transient = false;
  let locked = Number(process.env.TEST_WRITER || 0);
  if (process.env.TEST_ACTIVE) threads[0].status = { type: 'active' };
  let sequence = 0;
  const waiting = new Map();
  const write = o => console.log(JSON.stringify(o));
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params: p, result } = JSON.parse(line);
    if (!method && waiting.has(id)) {
      const { threadId, turn } = waiting.get(id);
      waiting.delete(id);
      turn.items.push({ type: 'agentMessage', text: JSON.stringify(result) });
      turn.status = 'completed';
      turn.completedAt = Date.now() / 1000;
      return write({ method: 'turn/completed', params: { threadId, turn } });
    }
    if (!id) return;
    const send = result => write({ id, result });
    const threadId = p.threadId;
    switch (method) {
      case 'initialize': return send({});
      case 'thread/unsubscribe': return send({ status: 'unsubscribed' });
      case 'account/login/start':
        signedIn = true;
        send({ type: 'chatgpt', authUrl: 'https://example.test/sign-in' });
        return write({ method: 'account/login/completed', params: { success: true } });
      case 'account/logout':
        signedIn = false;
        return send({});
      case 'account/read': return send({ account: !signedIn ? null : { type: 'chatgpt', email: work ? 'work@example.test' : 'home@example.test', planType: 'plus' } });
      case 'account/rateLimits/read':
        return send({ rateLimits: work ? { primary: window } : { secondary: window, primary: { ...window, windowDurationMins: 300, usedPercent: 12 } } });
      case 'model/list': return send({ data: ['a', 'b'].map(key => ({
        model: 'gpt-' + key, displayName: 'GPT-' + key, defaultReasoningEffort: key === 'a' ? 'low' : 'high',
        supportedReasoningEfforts: (key === 'a' ? ['low', 'medium'] : ['high', 'xhigh']).map(reasoningEffort => ({ reasoningEffort })),
      })) });
      case 'thread/list':
        if (process.env.TEST_CHECK_HOOK) {
          const file = require('node:path').join(process.env.FAKE_DIR, 'checks');
          const files = require('node:fs');
          files.appendFileSync(file, 'check\n');
          if (files.readFileSync(file, 'utf8') === 'check\n') process.exit(1);
        }
        if (process.env.TEST_STALL_LIST) return;
        return send({ data: threads.filter(t => !t.source || p.sourceKinds.includes(t.source)) });
      case 'thread/name/set':
        threads.find(t => t.id === threadId).name = p.name;
        return send({});
      case 'thread/start':
        if (process.env.TEST_START_DIR && p.cwd !== process.env.TEST_START_DIR) throw Error('Wrong start folder');
        threads.unshift({ id: next, source: 'appServer', cwd: '/repo/.claude/worktrees/job', preview: 'New', updatedAt: Date.now() / 1000 });
        return send({ thread: threads[0] });
      case 'thread/queue/list':
        if (!process.env.TEST_NATIVE) return write({ id, error: { code: -32601, message: 'Method not found' } });
        if (require('node:fs').existsSync(require('node:path').join(process.env.FAKE_DIR, 'consumed'))) desktopQueue.splice(1);
        return send({ data: desktopQueue, nextCursor: null });
      case 'thread/queue/add': {
        const entry = { ...p, id: 'watch-' + desktopQueue.length };
        desktopQueue.push(entry);
        require('node:fs').appendFileSync(require('node:path').join(process.env.FAKE_DIR, 'native.jsonl'), JSON.stringify(entry) + '\n');
        if (process.env.TEST_NATIVE === 'ambiguous') return send({});
        return send({ queuedSubmission: entry });
      }
      case 'thread/queue/delete': {
        if (p.queuedSubmissionId === 'desktop') throw Error('Tried to clear a desktop submission');
        const i = desktopQueue.findIndex(x => x.id === p.queuedSubmissionId);
        if (i >= 0) desktopQueue.splice(i, 1);
        return send({ deleted: i >= 0 });
      }
      case 'thread/resume':
        if (locked-- > 0) {
          transient = !!process.env.TEST_TRANSIENT;
          return write({ id, error: { message: 'thread already has an active writer' } });
        }
        if (typeof p.config?.['features.default_mode_request_user_input'] !== 'boolean') throw Error('Questions were not configured');
        if (p.sandbox !== 'read-only' || !['never', 'on-request'].includes(p.approvalPolicy)) throw Error('Unexpected permissions');
        if (process.env.TEST_SLOW_RESUME && locked < -1) {
          return setTimeout(() => send({ thread: threads.find(t => t.id === threadId) }), 800);
        }
        return send({ thread: threads.find(t => t.id === threadId) });
      case 'thread/goal/get': return send({ goal: null });
      case 'thread/backgroundTerminals/list': return send({ data: history.get(threadId)?.[0]?.status !== 'inProgress' ? [] : [{ itemId: 'term', command: 'npm test', processId: '12' }] });
      case 'thread/read': return send({ thread: { parentThreadId: session, model: 'gpt-b' } });
      case 'thread/turns/list':
        if (process.env.TEST_INBOX_TURN) return send({ data: [{ id: process.env.TEST_INBOX_TURN, items: [], status: 'interrupted' }] });
        if (transient && p.limit === 1) {
          transient = false;
          return write({ id, error: { message: 'Temporary read failure' } });
        }
        if (process.env.TEST_WINDOW) {
          const count = Number(require('node:fs').readFileSync(require('node:path').join(process.env.FAKE_DIR, 'count'), 'utf8'));
          const content = [{ type: 'text', text: process.env.TEST_WINDOW }];
          const items = [{ type: 'userMessage', content }, ...Array.from({ length: count }, (_, i) => ({ type: 'agentMessage', text: 'Reply ' + i }))];
          return send({ data: [{ startedAt: 1, status: 'completed', items }] });
        }
        const rows = history.get(threadId) || [];
        return send({ data: p.itemsView === 'full' ? rows : rows.map(t => ({ ...t, items: t.items.filter(i => !i.steered) })) });
      case 'thread/compact/start':
        send({});
        write({ method: 'turn/started', params: { threadId, turn: { id: 'compact' } } });
        return write({ method: 'turn/completed', params: { threadId, turn: { id: 'compact' } } });
      case 'turn/steer': {
        const turn = history.get(threadId)?.[0];
        if (turn?.status !== 'inProgress' || turn.id !== p.expectedTurnId)
          return write({ id, error: { message: 'Wrong turn' } });
        turn.items.push({ type: 'userMessage', content: p.input, steered: true });
        return send({ turnId: turn.id });
      }
      case 'turn/start': {
        if (process.env.TEST_START_FAIL && p.input[0].text.endsWith('fail me')) {
          return write({ id, error: { message: 'Failed to start' } });
        }
        require('node:fs').appendFileSync(require('node:path').join(process.env.FAKE_DIR, 'inputs.jsonl'),
          JSON.stringify({ text: p.input[0].text, policy: p.sandboxPolicy }) + '\n');
        require('node:fs').appendFileSync(require('node:path').join(process.env.FAKE_DIR, 'turns.jsonl'), JSON.stringify({ model: p.model, effort: p.effort, work }) + '\n');
        write({ method: 'thread/tokenUsage/updated', params: { threadId, tokenUsage: { last: { totalTokens: 105 }, total: { totalTokens: 10000 }, modelContextWindow: 300 } } });
        const turn = { id: 'turn' + ++sequence, status: 'inProgress', startedAt: Date.now() / 1000,
          items: [{ type: 'userMessage', content: p.input }, { type: 'reasoning', text: 'private' }] };
        history.set(threadId, [turn]);
        send({ turn });
        const text = p.input[0].text;
        const params = { threadId, turnId: turn.id };
        if (text.endsWith('workflow')) {
          write({ method: 'turn/plan/updated', params: { ...params, plan: [
            { step: 'Read', status: 'completed' }, { step: 'Test', status: 'inProgress' }, { step: 'Write', status: 'pending' },
          ] } });
          const item = { type: 'subAgentActivity', kind: 'started', agentThreadId: 'child', agentPath: 'Review', model: 'gpt-b', reasoningEffort: 'high' };
          write({ method: 'item/started', params: { ...params, item } });
          history.set('child', [{ status: 'completed', items: [{ type: 'agentMessage', text: 'Reviewed' }] }]);
          return;
        }
        if (text.endsWith('question') || text.endsWith('permission')) {
          const ask = text.endsWith('question');
          const requestId = 'ask' + sequence;
          waiting.set(requestId, { threadId, turn });
          return write({ id: requestId, method: ask ? 'item/tool/requestUserInput' : 'item/commandExecution/requestApproval',
            params: { ...params, command: 'npm test', cwd: 'work', questions: [{ id: 'color', question: 'Which color?', options: [{ label: 'Blue' }] }] } });
        }
        if (text.endsWith('queue first')) {
          setTimeout(() => {
            turn.status = process.env.TEST_TURN_ERROR ? 'failed' : 'completed';
            if (process.env.TEST_TURN_ERROR) turn.error = { message: 'Usage limit' };
            write({ method: 'turn/completed', params: { threadId, turn } });
          }, 800);
          return;
        }
        if (text.endsWith('wait')) return;
        turn.items.push({ type: 'agentMessage', text: 'Hello Claude' });
        turn.completedAt = Date.now() / 1000;
        turn.status = 'completed';
        return write({ method: 'turn/completed', params: { threadId, turn } });
      }
      case 'turn/interrupt': {
        const [turn] = history.get(threadId);
        if (p.turnId !== turn.id) throw Error('Wrong turn');
        turn.status = 'interrupted';
        write({ method: 'turn/completed', params: { threadId, turn } });
        return send({});
      }
      default: throw Error(method);
    }
  });
}

function fixture(b) {
  const file = b.at('fake', 'preload.js');
  // Node looks for its main script after the preload. Use a fixture in place of the Codex binary.
  fs.writeFileSync(b.at('fake', 'server.js'), '(' + fake.toString() + ')();');
  fs.appendFileSync(file, "\nconst spawnApp = cp.spawn; cp.spawn = (cmd,args,opts) => cmd === 'fake-codex' ? spawnApp(process.execPath, [path.join(process.env.FAKE_DIR, 'server.js')], opts) : spawnApp(cmd,args,opts);\n");
  return { CUFF_CODEX: '1', CUFF_CODEX_BIN: 'fake-codex', TEST_IDS: JSON.stringify({ session, next }) };
}
module.exports = { fixture, session, next };
