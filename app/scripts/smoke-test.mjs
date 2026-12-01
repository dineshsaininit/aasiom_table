// End-to-end smoke test against a running server: node scripts/smoke-test.mjs [serverUrl] [adminEmail] [adminPassword]
// Creates two temporary members, chats, uploads a file, holds a short meeting, then cleans up after itself.
import { io } from 'socket.io-client';

const SERVER = process.argv[2] || 'http://localhost:4000';
const ADMIN = { email: process.argv[3] || 'admin@aasiom.com', password: process.argv[4] || 'Admin@123' };
const stamp = Date.now();
let failures = 0;

const check = (label, ok, extra = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};

async function call(token, path, { method = 'GET', body, form } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${SERVER}/api${path}`, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${data.error || ''}`);
  return data;
}
const connect = (token) =>
  new Promise((resolve, reject) => {
    const s = io(SERVER, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (s, ev, ms = 5000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms); s.once(ev, (d) => { clearTimeout(t); res(d); }); });

const admin = await call(null, '/auth/login', { method: 'POST', body: ADMIN });
check('admin login', Boolean(admin.token));

const mk = (n) => call(admin.token, '/users', { method: 'POST', body: { name: `Smoke ${n}`, email: `smoke-${n}-${stamp}@test.local`, password: 'secret123', title: 'Tester' } });
const ua = (await mk('Alpha')).user;
const ub = (await mk('Beta')).user;
check('admin adds members', Boolean(ua.id && ub.id));

const A = await call(null, '/auth/login', { method: 'POST', body: { email: ua.email, password: 'secret123' } });
const B = await call(null, '/auth/login', { method: 'POST', body: { email: ub.email, password: 'secret123' } });
check('new members can log in', Boolean(A.token && B.token));

const sa = await connect(A.token);
const sb = await connect(B.token);
check('sockets connect', sa.connected && sb.connected);

// Group chat ("The Table" conversation everyone is in)
const convsB = (await call(B.token, '/conversations')).conversations;
const tableConv = convsB.find((c) => c.type === 'table');
check('new member is in The Table group chat', Boolean(tableConv));
const gotGroup = once(sb, 'message:new');
await call(A.token, `/conversations/${tableConv.id}/messages`, { method: 'POST', body: { body: 'Hello team (smoke test)' } });
const gm = await gotGroup;
check('group message delivered live', gm.body === 'Hello team (smoke test)');

// Private chat
const dm = (await call(A.token, '/conversations/direct', { method: 'POST', body: { userId: ub.id } })).conversation;
await wait(200);
const gotDm = once(sb, 'message:new');
await call(A.token, `/conversations/${dm.id}/messages`, { method: 'POST', body: { body: 'Private hi' } });
check('private message delivered live', (await gotDm).body === 'Private hi');
const convsBAfter = (await call(B.token, '/conversations')).conversations;
check('unread counter works', convsBAfter.find((c) => c.id === dm.id)?.unread === 1);

// Document in a DM: visible to B, not to admin
const form = new FormData();
form.append('file', new Blob(['quarterly numbers'], { type: 'text/plain' }), 'smoke-notes.txt');
form.append('conversationId', String(dm.id));
const up = await call(A.token, '/documents', { method: 'POST', form });
const bDocs = (await call(B.token, '/documents')).documents;
const adminDocs = (await call(admin.token, '/documents')).documents;
check('file shared in private chat reaches recipient', bDocs.some((d) => d.id === up.document.id));
check('private file hidden from non-members', !adminDocs.some((d) => d.id === up.document.id));
const dl = await fetch(`${SERVER}/api/documents/${up.document.id}/download`, { headers: { Authorization: `Bearer ${B.token}` } });
check('document downloads', (await dl.text()) === 'quarterly numbers');

// Meeting at the table
const statusLive = once(sb, 'table:status');
const joinA = await sa.timeout(8000).emitWithAck('table:join', { mic: true, cam: true });
check('A sits at the table → meeting starts', joinA.ok && Boolean(joinA.meetingId), `meeting #${joinA.meetingId}`);
const st = await statusLive;
check('everyone sees the table is live', st.live && st.people.some((p) => p.id === ua.id));
const peerJoined = once(sa, 'table:peer-joined');
const joinB = await sb.timeout(8000).emitWithAck('table:join', { mic: true, cam: false });
check('B joins the same meeting', joinB.meetingId === joinA.meetingId && joinB.peers.length === 1);
check('A is told B joined (for WebRTC)', (await peerJoined).user.id === ub.id);
const relayed = once(sb, 'rtc:signal');
sa.emit('rtc:signal', { to: joinB.selfId, data: { description: { type: 'offer', sdp: 'x' } } });
check('WebRTC signalling relayed', (await relayed).from === joinA.selfId);

sa.emit('table:rename', 'Smoke test sync');
sa.emit('table:chat', 'In-meeting chat line');
sb.emit('table:highlight', 'Decision: ship on Friday');
await call(A.token, `/meetings/${joinA.meetingId}/transcript`, { method: 'POST', body: { text: 'We need to update the roadmap by Friday.' } });
await wait(600);
const ended = once(sa, 'meeting:ended', 8000);
sa.emit('table:leave');
sb.emit('table:leave');
await ended;
const m = (await call(admin.token, `/meetings/${joinA.meetingId}`)).meeting;
check('meeting saved with its name', m.title === 'Smoke test sync' && m.status === 'ended');
check('transcript + chat + highlight + events saved', ['speech', 'chat', 'highlight', 'event'].every((k) => m.entries.some((e) => e.kind === k)), `${m.entries.length} entries`);
check('participants recorded', m.participants.length === 2);
check('action items auto-detected', m.actions.some((a) => a.auto && /roadmap/.test(a.text)), m.actions.map((a) => a.text).join(' | '));
check('meeting ended exactly once (no duplicate action items)', new Set(m.actions.map((a) => a.text)).size === m.actions.length);
const listed =(await call(A.token, '/meetings?q=roadmap')).meetings;
check('meeting searchable by what was said', listed.some((x) => x.id === m.id));

// Clean up everything this test created.
sa.close();
sb.close();
await call(admin.token, `/meetings/${m.id}`, { method: 'DELETE' });
await call(A.token, `/documents/${up.document.id}`, { method: 'DELETE' });
const { q } = await import('../../server/src/db.js').catch(() => ({}));
if (q) {
  await q(`DELETE FROM conversations WHERE id=$1`, [dm.id]);
  await q(`DELETE FROM messages WHERE conversation_id=$1 AND body='Hello team (smoke test)'`, [tableConv.id]);
  await q(`DELETE FROM users WHERE id = ANY($1)`, [[ua.id, ub.id]]);
  console.log('cleaned up test data');
} else {
  await call(admin.token, `/users/${ua.id}`, { method: 'PATCH', body: { active: false } });
  await call(admin.token, `/users/${ub.id}`, { method: 'PATCH', body: { active: false } });
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
