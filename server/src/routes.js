import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { q, tableConversationId } from './db.js';
import { USER_FIELDS, publicUser, signToken, requireAuth, requireAdmin } from './auth.js';
import { addEntry, loadEntries } from './meetings.js';

export const router = Router();

const MAX_DOC_MB = Number(process.env.MAX_DOC_MB || 25);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_MB * 1024 * 1024 } });
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

const io = (req) => req.app.get('io');
const transcriptionEnabled = () => Boolean(process.env.TRANSCRIBE_API_KEY);

// ───────────────────────── public ─────────────────────────

router.get('/health', (_req, res) => res.json({ ok: true, name: 'Aasiom Table' }));

router.post('/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const { rows } = await q(`SELECT * FROM users WHERE email=$1`, [email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'Wrong email or password.' });
  }
  if (!user.active) return res.status(403).json({ error: 'This account has been deactivated by an admin.' });
  res.json({ token: signToken(user), user: publicUser(user) });
});

// Everything below needs a signed-in member.
router.use(requireAuth);

router.get('/config', (_req, res) => {
  res.json({ transcription: transcriptionEnabled() ? 'server' : 'device', maxDocMb: MAX_DOC_MB });
});

// ───────────────────────── profile ─────────────────────────

router.get('/me', (req, res) => res.json({ user: publicUser(req.user) }));

router.patch('/me', async (req, res) => {
  const { name, title, color, currentPassword, newPassword } = req.body || {};
  if (newPassword) {
    if (String(newPassword).length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    const { rows } = await q(`SELECT password_hash FROM users WHERE id=$1`, [req.user.id]);
    if (!(await bcrypt.compare(String(currentPassword || ''), rows[0].password_hash))) {
      return res.status(400).json({ error: 'Current password is not correct.' });
    }
    await q(`UPDATE users SET password_hash=$1 WHERE id=$2`, [await bcrypt.hash(String(newPassword), 10), req.user.id]);
  }
  const { rows } = await q(
    `UPDATE users SET name=COALESCE($1,name), title=COALESCE($2,title), color=COALESCE($3,color)
      WHERE id=$4 RETURNING ${USER_FIELDS}`,
    [name?.trim() || null, title ?? null, color || null, req.user.id]
  );
  const user = publicUser(rows[0]);
  io(req).emit('member:updated', user);
  res.json({ user });
});

// ───────────────────────── members ─────────────────────────

router.get('/users', async (_req, res) => {
  const { rows } = await q(`SELECT ${USER_FIELDS} FROM users ORDER BY active DESC, name`);
  res.json({ users: rows.map(publicUser) });
});

router.post('/users', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const role = req.body?.role === 'admin' ? 'admin' : 'member';
  const title = String(req.body?.title || '').trim();
  const color = req.body?.color || '#22c55e';
  if (!name || !email.includes('@')) return res.status(400).json({ error: 'Name and a valid email are required.' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  const exists = await q(`SELECT 1 FROM users WHERE email=$1`, [email]);
  if (exists.rows[0]) return res.status(409).json({ error: 'A member with this email already exists.' });

  const { rows } = await q(
    `INSERT INTO users (name, email, password_hash, role, title, color) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING ${USER_FIELDS}`,
    [name, email, await bcrypt.hash(password, 10), role, title, color]
  );
  const user = publicUser(rows[0]);
  const tableId = await tableConversationId();
  await q(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [tableId, user.id]);
  io(req).emit('member:added', user);
  res.status(201).json({ user });
});

router.patch('/users/:id', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { role, active, title, password } = req.body || {};
  if (id === req.user.id && (role === 'member' || active === false)) {
    return res.status(400).json({ error: "You can't remove your own admin access." });
  }
  if (password) {
    if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    await q(`UPDATE users SET password_hash=$1 WHERE id=$2`, [await bcrypt.hash(String(password), 10), id]);
  }
  const { rows } = await q(
    `UPDATE users SET role=COALESCE($1,role), active=COALESCE($2,active), title=COALESCE($3,title)
      WHERE id=$4 RETURNING ${USER_FIELDS}`,
    [role === 'admin' || role === 'member' ? role : null, typeof active === 'boolean' ? active : null, title ?? null, id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Member not found.' });
  const user = publicUser(rows[0]);
  io(req).emit('member:updated', user);
  if (user.active === false) io(req).in(`user:${id}`).disconnectSockets(true);
  res.json({ user });
});

// ───────────────────────── chat ─────────────────────────

async function isMember(conversationId, userId) {
  const { rows } = await q(`SELECT 1 FROM conversation_members WHERE conversation_id=$1 AND user_id=$2`, [conversationId, userId]);
  return Boolean(rows[0]);
}

async function conversationFor(userId, conversationId) {
  const { rows } = await q(
    `SELECT c.id, c.type, c.name, c.created_at,
            (SELECT json_agg(json_build_object('id',u.id,'name',u.name,'color',u.color,'title',u.title) ORDER BY u.name)
               FROM conversation_members m2 JOIN users u ON u.id=m2.user_id
              WHERE m2.conversation_id=c.id) AS members,
            lm.body AS last_body, lm.created_at AS last_at, lm.sender_id AS last_sender, lm.document_id AS last_doc,
            (SELECT count(*)::int FROM messages x
              WHERE x.conversation_id=c.id AND x.created_at > cm.last_read_at AND x.sender_id <> $1) AS unread
       FROM conversations c
       JOIN conversation_members cm ON cm.conversation_id=c.id AND cm.user_id=$1
       LEFT JOIN LATERAL (SELECT body, created_at, sender_id, document_id FROM messages
                           WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) lm ON true
      WHERE ($2::int IS NULL OR c.id=$2)
      ORDER BY (c.type='table') DESC, COALESCE(lm.created_at, c.created_at) DESC`,
    [userId, conversationId ?? null]
  );
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    name: r.name,
    createdAt: r.created_at,
    members: r.members || [],
    unread: r.unread,
    last: r.last_at ? { body: r.last_body, at: r.last_at, senderId: r.last_sender, hasDocument: Boolean(r.last_doc) } : null,
  }));
}

function formatMessage(r) {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    senderId: r.sender_id,
    body: r.body,
    createdAt: r.created_at,
    document: r.doc_id ? { id: r.doc_id, name: r.doc_name, size: r.doc_size, mime: r.doc_mime } : null,
  };
}

async function postMessage(req, conversationId, body, documentId = null) {
  const { rows } = await q(
    `INSERT INTO messages (conversation_id, sender_id, body, document_id) VALUES ($1,$2,$3,$4) RETURNING id`,
    [conversationId, req.user.id, body, documentId]
  );
  const full = await q(
    `SELECT m.*, d.id AS doc_id, d.name AS doc_name, d.size AS doc_size, d.mime AS doc_mime
       FROM messages m LEFT JOIN documents d ON d.id=m.document_id WHERE m.id=$1`,
    [rows[0].id]
  );
  const message = formatMessage(full.rows[0]);
  await q(`UPDATE conversation_members SET last_read_at=now() WHERE conversation_id=$1 AND user_id=$2`, [conversationId, req.user.id]);
  io(req).to(`conv:${conversationId}`).emit('message:new', message);
  return message;
}

router.get('/conversations', async (req, res) => {
  res.json({ conversations: await conversationFor(req.user.id) });
});

router.post('/conversations/direct', async (req, res) => {
  const other = Number(req.body?.userId);
  if (!other || other === req.user.id) return res.status(400).json({ error: 'Pick another member.' });
  const existing = await q(
    `SELECT c.id FROM conversations c
       JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=$1
       JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=$2
      WHERE c.type='direct' LIMIT 1`,
    [req.user.id, other]
  );
  let id = existing.rows[0]?.id;
  if (!id) {
    const c = await q(`INSERT INTO conversations (type, created_by) VALUES ('direct',$1) RETURNING id`, [req.user.id]);
    id = c.rows[0].id;
    await q(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2),($1,$3)`, [id, req.user.id, other]);
    io(req).in([`user:${req.user.id}`, `user:${other}`]).socketsJoin(`conv:${id}`);
  }
  const [conversation] = await conversationFor(req.user.id, id);
  res.json({ conversation });
});

router.post('/conversations/group', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const ids = [...new Set([req.user.id, ...(req.body?.memberIds || []).map(Number).filter(Boolean)])];
  if (!name) return res.status(400).json({ error: 'Give the group a name.' });
  if (ids.length < 2) return res.status(400).json({ error: 'Add at least one other member.' });
  const c = await q(`INSERT INTO conversations (type, name, created_by) VALUES ('group',$1,$2) RETURNING id`, [name, req.user.id]);
  const id = c.rows[0].id;
  for (const uid of ids) await q(`INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2)`, [id, uid]);
  io(req).in(ids.map((u) => `user:${u}`)).socketsJoin(`conv:${id}`);
  io(req).to(ids.map((u) => `user:${u}`)).emit('conversation:new', { id });
  const [conversation] = await conversationFor(req.user.id, id);
  res.status(201).json({ conversation });
});

router.get('/conversations/:id/messages', async (req, res) => {
  const id = Number(req.params.id);
  if (!(await isMember(id, req.user.id))) return res.status(403).json({ error: 'Not part of this chat.' });
  const before = req.query.before ? new Date(String(req.query.before)) : null;
  const { rows } = await q(
    `SELECT m.*, d.id AS doc_id, d.name AS doc_name, d.size AS doc_size, d.mime AS doc_mime
       FROM messages m LEFT JOIN documents d ON d.id=m.document_id
      WHERE m.conversation_id=$1 AND ($2::timestamptz IS NULL OR m.created_at < $2)
      ORDER BY m.created_at DESC LIMIT 60`,
    [id, before]
  );
  res.json({ messages: rows.reverse().map(formatMessage), hasMore: rows.length === 60 });
});

router.post('/conversations/:id/messages', async (req, res) => {
  const id = Number(req.params.id);
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Message is empty.' });
  if (body.length > 5000) return res.status(400).json({ error: 'Message is too long.' });
  if (!(await isMember(id, req.user.id))) return res.status(403).json({ error: 'Not part of this chat.' });
  res.status(201).json({ message: await postMessage(req, id, body) });
});

router.post('/conversations/:id/read', async (req, res) => {
  await q(`UPDATE conversation_members SET last_read_at=now() WHERE conversation_id=$1 AND user_id=$2`, [Number(req.params.id), req.user.id]);
  res.json({ ok: true });
});

// ───────────────────────── documents ─────────────────────────
// conversation_id NULL → shared library visible to all members.
// conversation_id set  → only visible to members of that chat.

const DOC_VISIBLE = `(d.conversation_id IS NULL OR EXISTS (
  SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=d.conversation_id AND cm.user_id=$1))`;

router.get('/documents', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const { rows } = await q(
    `SELECT d.id, d.name, d.mime, d.size, d.description, d.created_at, d.conversation_id,
            u.id AS u_id, u.name AS u_name, u.color AS u_color, c.type AS c_type, c.name AS c_name
       FROM documents d
       LEFT JOIN users u ON u.id=d.uploaded_by
       LEFT JOIN conversations c ON c.id=d.conversation_id
      WHERE ${DOC_VISIBLE} AND ($2 = '' OR d.name ILIKE '%'||$2||'%' OR d.description ILIKE '%'||$2||'%')
      ORDER BY d.created_at DESC LIMIT 500`,
    [req.user.id, search]
  );
  res.json({
    documents: rows.map((r) => ({
      id: r.id,
      name: r.name,
      mime: r.mime,
      size: r.size,
      description: r.description,
      createdAt: r.created_at,
      conversationId: r.conversation_id,
      source: r.conversation_id ? (r.c_type === 'direct' ? 'Direct chat' : r.c_name) : 'Library',
      uploader: r.u_id ? { id: r.u_id, name: r.u_name, color: r.u_color } : null,
    })),
  });
});

router.post('/documents', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file was attached.' });
  const conversationId = req.body.conversationId ? Number(req.body.conversationId) : null;
  if (conversationId && !(await isMember(conversationId, req.user.id))) return res.status(403).json({ error: 'Not part of this chat.' });
  const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
  const { rows } = await q(
    `INSERT INTO documents (name, mime, size, data, description, uploaded_by, conversation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, mime, size, created_at`,
    [name, req.file.mimetype || 'application/octet-stream', req.file.size, req.file.buffer, String(req.body.description || ''), req.user.id, conversationId]
  );
  const doc = rows[0];
  let message = null;
  if (conversationId) {
    message = await postMessage(req, conversationId, String(req.body.message || '').trim(), doc.id);
  } else {
    io(req).emit('document:new', { id: doc.id, name: doc.name, by: req.user.name });
  }
  res.status(201).json({ document: { id: doc.id, name: doc.name, mime: doc.mime, size: doc.size, createdAt: doc.created_at }, message });
});

router.get('/documents/:id/download', async (req, res) => {
  const { rows } = await q(`SELECT d.name, d.mime, d.data FROM documents d WHERE d.id=$2 AND ${DOC_VISIBLE}`, [req.user.id, Number(req.params.id)]);
  const doc = rows[0];
  if (!doc) return res.status(404).json({ error: 'Document not found.' });
  res.setHeader('Content-Type', doc.mime);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`);
  res.send(doc.data);
});

router.delete('/documents/:id', async (req, res) => {
  const { rows } = await q(`SELECT uploaded_by FROM documents WHERE id=$1`, [Number(req.params.id)]);
  if (!rows[0]) return res.status(404).json({ error: 'Document not found.' });
  if (rows[0].uploaded_by !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only the uploader or an admin can delete this.' });
  }
  await q(`DELETE FROM documents WHERE id=$1`, [Number(req.params.id)]);
  io(req).emit('document:deleted', { id: Number(req.params.id) });
  res.json({ ok: true });
});

// ───────────────────────── announcements ─────────────────────────

router.get('/announcements', async (_req, res) => {
  const { rows } = await q(
    `SELECT a.id, a.body, a.created_at, u.name, u.color FROM announcements a
       LEFT JOIN users u ON u.id=a.created_by ORDER BY a.created_at DESC LIMIT 10`
  );
  res.json({ announcements: rows.map((r) => ({ id: r.id, body: r.body, createdAt: r.created_at, author: r.name, color: r.color })) });
});

router.post('/announcements', requireAdmin, async (req, res) => {
  const body = String(req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'Announcement is empty.' });
  const { rows } = await q(`INSERT INTO announcements (body, created_by) VALUES ($1,$2) RETURNING id, created_at`, [body, req.user.id]);
  const a = { id: rows[0].id, body, createdAt: rows[0].created_at, author: req.user.name, color: req.user.color };
  io(req).emit('announcement:new', a);
  res.status(201).json({ announcement: a });
});

router.delete('/announcements/:id', requireAdmin, async (req, res) => {
  await q(`DELETE FROM announcements WHERE id=$1`, [Number(req.params.id)]);
  io(req).emit('announcement:deleted', { id: Number(req.params.id) });
  res.json({ ok: true });
});

// ───────────────────────── dashboard ─────────────────────────

router.get('/stats', async (req, res) => {
  const { rows } = await q(
    `SELECT (SELECT count(*)::int FROM users WHERE active) AS members,
            (SELECT count(*)::int FROM documents d WHERE ${DOC_VISIBLE}) AS documents,
            (SELECT count(*)::int FROM meetings) AS meetings,
            (SELECT COALESCE(sum(EXTRACT(EPOCH FROM (COALESCE(ended_at, now()) - started_at))),0)::int FROM meetings) AS meeting_seconds,
            (SELECT count(*)::int FROM messages m JOIN conversation_members cm
               ON cm.conversation_id=m.conversation_id AND cm.user_id=$1
              WHERE m.created_at > now() - interval '24 hours') AS messages_today`,
    [req.user.id]
  );
  const r = rows[0];
  res.json({ members: r.members, documents: r.documents, meetings: r.meetings, meetingSeconds: r.meeting_seconds, messagesToday: r.messages_today });
});

// ───────────────────────── meetings / discussions ─────────────────────────

router.get('/meetings', async (req, res) => {
  const search = String(req.query.q || '').trim();
  const { rows } = await q(
    `SELECT m.*, su.name AS starter,
            (SELECT json_agg(json_build_object('id',u.id,'name',u.name,'color',u.color))
               FROM meeting_participants p JOIN users u ON u.id=p.user_id WHERE p.meeting_id=m.id) AS participants,
            (SELECT count(*)::int FROM meeting_entries e WHERE e.meeting_id=m.id AND e.kind='speech') AS speech_count,
            (SELECT count(*)::int FROM meeting_entries e WHERE e.meeting_id=m.id AND e.kind='chat') AS chat_count,
            (SELECT count(*)::int FROM action_items a WHERE a.meeting_id=m.id) AS action_count
       FROM meetings m LEFT JOIN users su ON su.id=m.started_by
      WHERE ($1 = '' OR m.title ILIKE '%'||$1||'%' OR m.notes ILIKE '%'||$1||'%'
             OR EXISTS (SELECT 1 FROM meeting_entries e WHERE e.meeting_id=m.id AND e.body ILIKE '%'||$1||'%'))
      ORDER BY m.started_at DESC LIMIT 200`,
    [search]
  );
  res.json({
    meetings: rows.map((m) => ({
      id: m.id,
      title: m.title,
      status: m.status,
      startedAt: m.started_at,
      endedAt: m.ended_at,
      startedBy: m.starter,
      participants: m.participants || [],
      speechCount: m.speech_count,
      chatCount: m.chat_count,
      actionCount: m.action_count,
    })),
  });
});

async function meetingDetail(id) {
  const { rows } = await q(`SELECT m.*, u.name AS starter FROM meetings m LEFT JOIN users u ON u.id=m.started_by WHERE m.id=$1`, [id]);
  const m = rows[0];
  if (!m) return null;
  const participants = await q(
    `SELECT u.id, u.name, u.color, u.title, p.joined_at, p.left_at FROM meeting_participants p
       JOIN users u ON u.id=p.user_id WHERE p.meeting_id=$1 ORDER BY p.joined_at`,
    [id]
  );
  const actions = await q(`SELECT * FROM action_items WHERE meeting_id=$1 ORDER BY auto, created_at`, [id]);
  return {
    id: m.id,
    title: m.title,
    status: m.status,
    notes: m.notes,
    startedAt: m.started_at,
    endedAt: m.ended_at,
    startedBy: m.starter,
    participants: participants.rows.map((p) => ({ id: p.id, name: p.name, color: p.color, title: p.title, joinedAt: p.joined_at, leftAt: p.left_at })),
    entries: await loadEntries(id),
    actions: actions.rows.map((a) => ({ id: a.id, text: a.text, done: a.done, auto: a.auto, createdAt: a.created_at })),
  };
}

router.get('/meetings/:id', async (req, res) => {
  const meeting = await meetingDetail(Number(req.params.id));
  if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });
  res.json({ meeting });
});

router.patch('/meetings/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { title, notes } = req.body || {};
  const { rows } = await q(
    `UPDATE meetings SET title=COALESCE($1,title), notes=COALESCE($2,notes) WHERE id=$3 RETURNING id, title, status`,
    [title?.trim() || null, notes ?? null, id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Meeting not found.' });
  if (title && rows[0].status === 'live') {
    req.app.get('table').title = rows[0].title;
    io(req).emit('table:renamed', { meetingId: id, title: rows[0].title });
  }
  res.json({ ok: true });
});

router.delete('/meetings/:id', requireAdmin, async (req, res) => {
  const { rows } = await q(`DELETE FROM meetings WHERE id=$1 AND status='ended' RETURNING id`, [Number(req.params.id)]);
  if (!rows[0]) return res.status(400).json({ error: 'Only finished meetings can be deleted.' });
  res.json({ ok: true });
});

router.post('/meetings/:id/actions', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Action item is empty.' });
  const { rows } = await q(`INSERT INTO action_items (meeting_id, text, created_by) VALUES ($1,$2,$3) RETURNING *`, [Number(req.params.id), text, req.user.id]);
  const a = rows[0];
  res.status(201).json({ action: { id: a.id, text: a.text, done: a.done, auto: a.auto, createdAt: a.created_at } });
});

router.patch('/actions/:id', async (req, res) => {
  await q(`UPDATE action_items SET done=COALESCE($1,done), text=COALESCE($2,text) WHERE id=$3`, [
    typeof req.body?.done === 'boolean' ? req.body.done : null,
    req.body?.text?.trim() || null,
    Number(req.params.id),
  ]);
  res.json({ ok: true });
});

router.delete('/actions/:id', async (req, res) => {
  await q(`DELETE FROM action_items WHERE id=$1`, [Number(req.params.id)]);
  res.json({ ok: true });
});

async function liveMeetingForUser(req) {
  const table = req.app.get('table');
  const id = Number(req.params.id);
  if (table.meetingId !== id) return null;
  for (const p of table.peers.values()) if (p.user.id === req.user.id) return id;
  return null;
}

const HALLUCINATIONS = /^(thank you\.?|thanks for watching!?|thank you for watching\.?|you|bye\.?|\.+|\[.*\]|\(.*\))$/i;

/** A short chunk of the speaker's own microphone, transcribed by an OpenAI-compatible Whisper endpoint. */
router.post('/meetings/:id/audio', audioUpload.single('audio'), async (req, res) => {
  if (!transcriptionEnabled()) return res.status(400).json({ error: 'Server transcription is not configured.' });
  const meetingId = await liveMeetingForUser(req);
  if (!meetingId) return res.status(403).json({ error: 'You are not at this table.' });
  if (!req.file) return res.status(400).json({ error: 'No audio.' });

  const form = new FormData();
  const ext = (req.file.mimetype || '').includes('mp4') ? 'mp4' : (req.file.mimetype || '').includes('ogg') ? 'ogg' : 'webm';
  form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype || 'audio/webm' }), `chunk.${ext}`);
  form.append('model', process.env.TRANSCRIBE_MODEL || 'whisper-large-v3-turbo');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (process.env.TRANSCRIBE_LANGUAGE) form.append('language', process.env.TRANSCRIBE_LANGUAGE);

  const r = await fetch(process.env.TRANSCRIBE_URL || 'https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.TRANSCRIBE_API_KEY}` },
    body: form,
  });
  if (!r.ok) {
    console.error('[transcribe]', r.status, (await r.text()).slice(0, 300));
    return res.status(502).json({ error: 'Transcription service failed.' });
  }
  const text = String((await r.json()).text || '').trim();
  if (!text || HALLUCINATIONS.test(text)) return res.json({ entry: null });
  res.json({ entry: await addEntry(io(req), meetingId, req.user, 'speech', text) });
});

/** Text already transcribed on the device (Web Speech API). */
router.post('/meetings/:id/transcript', async (req, res) => {
  const meetingId = await liveMeetingForUser(req);
  if (!meetingId) return res.status(403).json({ error: 'You are not at this table.' });
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  if (!text) return res.json({ entry: null });
  res.json({ entry: await addEntry(io(req), meetingId, req.user, 'speech', text) });
});
