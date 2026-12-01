import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Users, FolderOpen, ScrollText, MessageCircle, Megaphone, Send, Trash2, Clock, ChevronRight, Settings, Armchair } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { useCall } from '../lib/call.jsx';
import { duration, fullDate, timeAgo } from '../lib/format.js';
import RoundTable from '../components/RoundTable.jsx';
import { Avatar, AvatarStack, Empty, FileIcon } from '../components/ui.jsx';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function Dashboard() {
  const { user, users, online, table, socket, toast } = useApp();
  const { inCall, join, joining } = useCall();
  const navigate = useNavigate();
  const [stats, setStats] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [docs, setDocs] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    api('/stats').then(setStats).catch(() => {});
    api('/meetings').then((d) => setMeetings(d.meetings.slice(0, 5))).catch(() => {});
    api('/documents').then((d) => setDocs(d.documents.slice(0, 5))).catch(() => {});
    api('/announcements').then((d) => setAnnouncements(d.announcements)).catch(() => {});
  }, [table.live]);

  useEffect(() => {
    if (!socket) return;
    const add = (a) => setAnnouncements((as) => [a, ...as]);
    const del = ({ id }) => setAnnouncements((as) => as.filter((a) => a.id !== id));
    socket.on('announcement:new', add);
    socket.on('announcement:deleted', del);
    return () => {
      socket.off('announcement:new', add);
      socket.off('announcement:deleted', del);
    };
  }, [socket]);

  const post = async (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    try {
      await api('/announcements', { method: 'POST', body: { body: draft } });
      setDraft('');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const openDm = async (id) => {
    const { conversation } = await api('/conversations/direct', { method: 'POST', body: { userId: id } });
    navigate(`/chat/${conversation.id}`);
  };

  const onlineUsers = users.filter((u) => online.has(u.id) && u.id !== user.id && u.active);
  const first = user.name.split(' ')[0];

  return (
    <div className="page dashboard">
      <header className="page-head">
        <div>
          <p className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>
            {greeting()}, <span className="grad-text">{first}</span>
          </h1>
        </div>
        <div className="head-actions mobile-only">
          <Link to="/members" className="icon-btn glass" aria-label="Members">
            <Users size={19} />
          </Link>
          <Link to="/settings" className="icon-btn glass" aria-label="Settings">
            <Settings size={19} />
          </Link>
        </div>
      </header>

      <section className="hero glass">
        <div className="hero-copy">
          <span className={`chip ${table.live ? 'live' : ''}`}>
            <i className="dot" /> {table.live ? 'Meeting in progress' : 'The Table is open'}
          </span>
          <h2>{table.live ? table.title : 'Pull up a chair'}</h2>
          <p className="muted">
            {table.live
              ? `${table.people.map((p) => p.name.split(' ')[0]).join(', ')} ${table.people.length === 1 ? 'is' : 'are'} at the table right now. Jump in — the conversation is being recorded to Meeting Discussions.`
              : 'Anyone can sit down at any time. The moment someone joins, a meeting starts — with video, screen sharing, live captions and an automatic record.'}
          </p>
          <div className="row gap">
            <button
              className="btn primary lg"
              disabled={joining}
              onClick={() => {
                navigate('/table');
                if (!inCall) join();
              }}
            >
              <Armchair size={19} /> {inCall ? 'Return to the Table' : table.live ? 'Join the Table' : 'Start at the Table'}
            </button>
            <Link to="/discussions" className="btn ghost lg">
              Past discussions
            </Link>
          </div>
        </div>
        <div className="hero-visual">
          <RoundTable people={table.people} live={table.live} startedAt={table.startedAt} size={280} />
        </div>
      </section>

      <section className="stats">
        <Stat icon={Users} label="Members" value={stats?.members} to="/members" />
        <Stat icon={MessageCircle} label="Messages · 24h" value={stats?.messagesToday} to="/chat" />
        <Stat icon={FolderOpen} label="Documents" value={stats?.documents} to="/documents" />
        <Stat icon={ScrollText} label="Meetings" value={stats?.meetings} sub={stats ? `${duration(stats.meetingSeconds)} at the table` : ''} to="/discussions" />
      </section>

      <div className="dash-grid">
        <section className="card glass">
          <header className="card-head">
            <h3>
              <Megaphone size={18} /> Notice board
            </h3>
          </header>
          {user.role === 'admin' && (
            <form className="composer-inline" onSubmit={post}>
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Post an announcement to everyone…" maxLength={500} />
              <button className="icon-btn primary" aria-label="Post">
                <Send size={16} />
              </button>
            </form>
          )}
          {announcements.length === 0 ? (
            <Empty title="No announcements yet">{user.role === 'admin' ? 'Post one above — it pops up for every member.' : 'Admins can post notices here.'}</Empty>
          ) : (
            <ul className="notice-list">
              {announcements.map((a) => (
                <li key={a.id}>
                  <Avatar user={{ name: a.author, color: a.color }} size={30} />
                  <div>
                    <p>{a.body}</p>
                    <small className="muted">
                      {a.author} · {timeAgo(a.createdAt)}
                    </small>
                  </div>
                  {user.role === 'admin' && (
                    <button className="icon-btn ghost sm" onClick={() => api(`/announcements/${a.id}`, { method: 'DELETE' })} aria-label="Delete">
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card glass">
          <header className="card-head">
            <h3>
              <ScrollText size={18} /> Recent discussions
            </h3>
            <Link to="/discussions" className="link-btn">
              All <ChevronRight size={14} />
            </Link>
          </header>
          {meetings.length === 0 ? (
            <Empty title="No meetings yet">Join the Table to start the first one.</Empty>
          ) : (
            <ul className="list">
              {meetings.map((m) => (
                <li key={m.id}>
                  <Link to={`/discussions/${m.id}`} className="list-row">
                    <span className={`list-icon ${m.status === 'live' ? 'live' : ''}`}>
                      <ScrollText size={17} />
                    </span>
                    <span className="grow">
                      <strong>{m.title}</strong>
                      <small className="muted">
                        <Clock size={11} /> {fullDate(m.startedAt)}
                        {m.endedAt && ` · ${duration((new Date(m.endedAt) - new Date(m.startedAt)) / 1000)}`}
                      </small>
                    </span>
                    {m.status === 'live' ? <span className="chip live sm">LIVE</span> : <AvatarStack users={m.participants} size={24} max={3} />}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card glass">
          <header className="card-head">
            <h3>
              <span className="dot on" /> Online now
            </h3>
            <span className="muted tiny">{onlineUsers.length} members</span>
          </header>
          {onlineUsers.length === 0 ? (
            <Empty title="It's quiet">Nobody else is online right now.</Empty>
          ) : (
            <ul className="people-grid">
              {onlineUsers.map((u) => (
                <li key={u.id}>
                  <button onClick={() => openDm(u.id)} title={`Message ${u.name}`}>
                    <Avatar user={u} size={44} online />
                    <span>{u.name.split(' ')[0]}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card glass">
          <header className="card-head">
            <h3>
              <FolderOpen size={18} /> Latest documents
            </h3>
            <Link to="/documents" className="link-btn">
              All <ChevronRight size={14} />
            </Link>
          </header>
          {docs.length === 0 ? (
            <Empty title="No documents yet">Share files from Documents or straight from any chat.</Empty>
          ) : (
            <ul className="list">
              {docs.map((d) => (
                <li key={d.id}>
                  <Link to="/documents" className="list-row">
                    <FileIcon name={d.name} mime={d.mime} size={17} />
                    <span className="grow">
                      <strong className="ellipsis">{d.name}</strong>
                      <small className="muted">
                        {d.uploader?.name} · {timeAgo(d.createdAt)}
                      </small>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, sub, to }) {
  return (
    <Link to={to} className="stat glass">
      <span className="stat-icon">
        <Icon size={20} />
      </span>
      <span>
        <strong className="mono">{value ?? '—'}</strong>
        <small>{label}</small>
        {sub && <em>{sub}</em>}
      </span>
    </Link>
  );
}
