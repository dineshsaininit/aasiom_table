import { q } from './db.js';
import { publicUser, userFromToken } from './auth.js';
import { addEntry, endMeeting, loadEntries } from './meetings.js';

/** There is one shared "Table". When the first person sits down a meeting starts; when the last one leaves it ends. */
export const table = {
  meetingId: null,
  title: '',
  startedAt: null,
  creating: null,
  peers: new Map(), // socketId -> { user, state: { mic, cam, screen, hand } }
};

const online = new Map(); // userId -> number of connected sockets

function tableStatus() {
  const people = new Map();
  for (const p of table.peers.values()) people.set(p.user.id, p.user);
  return {
    live: Boolean(table.meetingId),
    meetingId: table.meetingId,
    title: table.title,
    startedAt: table.startedAt,
    people: [...people.values()],
  };
}

const defaultTitle = () => {
  const d = new Date();
  return `Table session · ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

export function setupSockets(io) {
  const broadcastStatus = () => io.emit('table:status', tableStatus());

  io.use(async (socket, next) => {
    try {
      const user = await userFromToken(socket.handshake.auth?.token);
      if (!user) return next(new Error('unauthorized'));
      socket.data.user = publicUser(user);
      next();
    } catch (err) {
      console.error('[socket auth] database unavailable:', err.message);
      next(new Error('unavailable')); // client keeps retrying; it does NOT log out
    }
  });

  async function leaveTable(socket) {
    const peer = table.peers.get(socket.id);
    if (!peer) return;
    table.peers.delete(socket.id);
    socket.leave('table');
    io.to('table').emit('table:peer-left', { socketId: socket.id });
    const meetingId = table.meetingId;

    // Decide synchronously, before any await, so two people leaving at once can't both end the meeting.
    const stillHere = [...table.peers.values()].some((p) => p.user.id === peer.user.id);
    const lastOut = table.peers.size === 0;
    if (lastOut) {
      table.meetingId = null;
      table.title = '';
      table.startedAt = null;
    }
    broadcastStatus();

    if (!stillHere) {
      await q(`UPDATE meeting_participants SET left_at=now() WHERE meeting_id=$1 AND user_id=$2`, [meetingId, peer.user.id]);
      await addEntry(io, meetingId, null, 'event', `${peer.user.name} left the table`);
    }
    if (lastOut) {
      await endMeeting(meetingId);
      io.emit('meeting:ended', { meetingId });
    }
  }

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);
    try {
      const convs = await q(`SELECT conversation_id FROM conversation_members WHERE user_id=$1`, [user.id]);
      socket.join(convs.rows.map((r) => `conv:${r.conversation_id}`));
    } catch (err) {
      console.error('[socket] could not load chats, reconnecting client:', err.message);
      return socket.disconnect(); // the client reconnects automatically and tries again
    }

    online.set(user.id, (online.get(user.id) || 0) + 1);
    io.emit('presence', { userId: user.id, online: true });
    socket.emit('presence:list', [...online.keys()]);
    socket.emit('table:status', tableStatus());

    socket.on('typing', ({ conversationId } = {}) => {
      const room = `conv:${conversationId}`;
      if (socket.rooms.has(room)) socket.to(room).emit('typing', { conversationId, userId: user.id });
    });

    socket.on('table:join', async (state = {}, ack = () => {}) => {
      try {
        if (!table.peers.has(socket.id)) {
          if (!table.meetingId) {
            if (!table.creating) {
              table.creating = (async () => {
                const title = defaultTitle();
                const { rows } = await q(`INSERT INTO meetings (title, started_by) VALUES ($1,$2) RETURNING id, started_at`, [title, user.id]);
                table.meetingId = rows[0].id;
                table.title = title;
                table.startedAt = rows[0].started_at;
              })().finally(() => (table.creating = null));
            }
            await table.creating;
          }
          const alreadyHere = [...table.peers.values()].some((p) => p.user.id === user.id);
          const peerState = { mic: Boolean(state.mic), cam: Boolean(state.cam), screen: false, hand: false };
          table.peers.set(socket.id, { user, state: peerState });
          socket.join('table');
          socket.to('table').emit('table:peer-joined', { socketId: socket.id, user, state: peerState });
          await q(
            `INSERT INTO meeting_participants (meeting_id, user_id) VALUES ($1,$2)
             ON CONFLICT (meeting_id, user_id) DO UPDATE SET left_at=NULL`,
            [table.meetingId, user.id]
          );
          if (!alreadyHere) await addEntry(io, table.meetingId, null, 'event', `${user.name} joined the table`);
        }
        const peers = [...table.peers.entries()]
          .filter(([sid]) => sid !== socket.id)
          .map(([socketId, p]) => ({ socketId, user: p.user, state: p.state }));
        ack({
          ok: true,
          selfId: socket.id,
          meetingId: table.meetingId,
          title: table.title,
          startedAt: table.startedAt,
          peers,
          entries: await loadEntries(table.meetingId),
        });
        broadcastStatus();
      } catch (err) {
        console.error('[table:join]', err);
        ack({ ok: false, error: 'Could not join the table.' });
      }
    });

    socket.on('table:leave', () => leaveTable(socket).catch((e) => console.error('[table:leave]', e)));

    // WebRTC offer/answer/ICE relay between two people at the table.
    socket.on('rtc:signal', ({ to, data } = {}) => {
      if (table.peers.has(socket.id) && table.peers.has(to)) io.to(to).emit('rtc:signal', { from: socket.id, data });
    });

    socket.on('table:state', (patch = {}) => {
      const peer = table.peers.get(socket.id);
      if (!peer) return;
      for (const k of ['mic', 'cam', 'screen', 'hand']) if (k in patch) peer.state[k] = Boolean(patch[k]);
      socket.to('table').emit('table:peer-state', { socketId: socket.id, state: peer.state });
    });

    socket.on('table:chat', async (body) => {
      const text = String(body || '').trim().slice(0, 2000);
      if (text && table.peers.has(socket.id)) await addEntry(io, table.meetingId, user, 'chat', text);
    });

    socket.on('table:highlight', async (body) => {
      const text = String(body || '').trim().slice(0, 500) || 'Important moment';
      if (table.peers.has(socket.id)) await addEntry(io, table.meetingId, user, 'highlight', text);
    });

    socket.on('table:react', (emoji) => {
      if (table.peers.has(socket.id)) io.to('table').emit('table:react', { socketId: socket.id, user, emoji: String(emoji).slice(0, 8) });
    });

    socket.on('table:rename', async (title) => {
      const t = String(title || '').trim().slice(0, 140);
      if (!t || !table.peers.has(socket.id)) return;
      table.title = t;
      await q(`UPDATE meetings SET title=$1 WHERE id=$2`, [t, table.meetingId]);
      io.emit('table:renamed', { meetingId: table.meetingId, title: t });
      broadcastStatus();
    });

    socket.on('disconnect', async () => {
      try {
        await leaveTable(socket);
      } catch (e) {
        console.error('[disconnect]', e);
      }
      const n = (online.get(user.id) || 1) - 1;
      if (n <= 0) {
        online.delete(user.id);
        await q(`UPDATE users SET last_seen=now() WHERE id=$1`, [user.id]).catch(() => {});
        io.emit('presence', { userId: user.id, online: false, lastSeen: new Date().toISOString() });
      } else {
        online.set(user.id, n);
      }
    });
  });
}
