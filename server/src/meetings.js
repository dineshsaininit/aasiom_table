import { q } from './db.js';

export function formatEntry(row, user) {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    kind: row.kind,
    body: row.body,
    createdAt: row.created_at,
    user: user ? { id: user.id, name: user.name, color: user.color } : null,
  };
}

/** Saves a transcript line / chat / event / highlight and pushes it live to everyone at the table. */
export async function addEntry(io, meetingId, user, kind, body) {
  const { rows } = await q(
    `INSERT INTO meeting_entries (meeting_id, user_id, kind, body) VALUES ($1,$2,$3,$4) RETURNING *`,
    [meetingId, user?.id ?? null, kind, body]
  );
  const entry = formatEntry(rows[0], user);
  // Everyone gets it: people at the table, and anyone following the live record in Meeting Discussions.
  io.emit('table:entry', entry);
  return entry;
}

export async function loadEntries(meetingId) {
  const { rows } = await q(
    `SELECT e.*, u.name AS u_name, u.color AS u_color
       FROM meeting_entries e LEFT JOIN users u ON u.id = e.user_id
      WHERE e.meeting_id=$1 ORDER BY e.created_at, e.id`,
    [meetingId]
  );
  return rows.map((r) => formatEntry(r, r.user_id ? { id: r.user_id, name: r.u_name, color: r.u_color } : null));
}

const ACTION_RE =
  /\b(i will|i'll|we will|we'll|you will|need to|needs to|have to|has to|should|must|action item|to-?do|follow up|follow-up|let's|lets|deadline|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week|end of (the )?(day|week|month)))\b/i;

/** Closes a meeting and pulls likely action items out of what was said and typed. */
export async function endMeeting(meetingId) {
  await q(`UPDATE meetings SET status='ended', ended_at=now() WHERE id=$1`, [meetingId]);
  await q(`UPDATE meeting_participants SET left_at=COALESCE(left_at, now()) WHERE meeting_id=$1`, [meetingId]);

  const { rows } = await q(
    `SELECT e.body, u.name FROM meeting_entries e LEFT JOIN users u ON u.id=e.user_id
      WHERE e.meeting_id=$1 AND e.kind IN ('speech','chat','highlight') ORDER BY e.created_at`,
    [meetingId]
  );
  const seen = new Set();
  const items = [];
  for (const r of rows) {
    // Split long transcript chunks into sentences so each action item is short.
    for (const sentence of r.body.split(/(?<=[.!?])\s+/)) {
      const s = sentence.trim();
      if (s.length < 8 || s.length > 240 || !ACTION_RE.test(s)) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(r.name ? `${s} — ${r.name}` : s);
      if (items.length >= 20) break;
    }
    if (items.length >= 20) break;
  }
  for (const text of items) {
    await q(`INSERT INTO action_items (meeting_id, text, auto) VALUES ($1,$2,true)`, [meetingId, text]);
  }
}
