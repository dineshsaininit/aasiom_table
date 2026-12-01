import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ScrollText, Clock, MessageSquareText, ListChecks, Mic, Calendar } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { duration, fullDate, timeAgo } from '../lib/format.js';
import { AvatarStack, Empty, Spinner } from '../components/ui.jsx';

export default function Discussions() {
  const { socket, table } = useApp();
  const [meetings, setMeetings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api(`/meetings?q=${encodeURIComponent(search)}`)
        .then((d) => setMeetings(d.meetings))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [search, table.live, table.meetingId]);

  useEffect(() => {
    if (!socket) return;
    const reload = () => api(`/meetings?q=${encodeURIComponent(search)}`).then((d) => setMeetings(d.meetings));
    socket.on('meeting:ended', reload);
    return () => socket.off('meeting:ended', reload);
  }, [socket, search]);

  // Group meetings by month for a timeline feel.
  const groups = [];
  for (const m of meetings) {
    const key = new Date(m.startedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const g = groups.find((x) => x.key === key);
    g ? g.items.push(m) : groups.push({ key, items: [m] });
  }

  return (
    <div className="page discussions">
      <header className="page-head">
        <div>
          <p className="eyebrow">Meeting archive</p>
          <h1>Meeting Discussions</h1>
          <p className="muted">Every session at the Table — with transcript, chat, highlights and action items.</p>
        </div>
      </header>
      <div className="toolbar">
        <div className="search grow">
          <Search size={16} />
          <input placeholder="Search titles, notes and everything that was said…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {loading ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : meetings.length === 0 ? (
        <Empty icon={ScrollText} title={search ? 'No meetings match that search' : 'No meetings yet'}>
          {search ? 'Try different words — transcripts are searched too.' : 'When someone joins the Table, the meeting and its transcript will appear here.'}
        </Empty>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="month">
            <h4 className="month-label">
              <Calendar size={14} /> {g.key}
            </h4>
            <div className="meeting-grid">
              {g.items.map((m) => {
                const secs = ((m.endedAt ? new Date(m.endedAt) : new Date()) - new Date(m.startedAt)) / 1000;
                return (
                  <Link key={m.id} to={`/discussions/${m.id}`} className={`meeting-card glass ${m.status === 'live' ? 'live' : ''}`}>
                    <div className="mc-top">
                      <span className="mc-date">
                        <b>{new Date(m.startedAt).getDate()}</b>
                        <small>{new Date(m.startedAt).toLocaleDateString(undefined, { month: 'short' })}</small>
                      </span>
                      {m.status === 'live' ? <span className="chip live sm">● LIVE</span> : <small className="muted">{timeAgo(m.startedAt)}</small>}
                    </div>
                    <h3>{m.title}</h3>
                    <p className="muted tiny">
                      <Clock size={12} /> {fullDate(m.startedAt)} · {duration(secs)}
                    </p>
                    <div className="mc-stats">
                      <span title="Transcript lines">
                        <Mic size={13} /> {m.speechCount}
                      </span>
                      <span title="Chat messages">
                        <MessageSquareText size={13} /> {m.chatCount}
                      </span>
                      <span title="Action items">
                        <ListChecks size={13} /> {m.actionCount}
                      </span>
                    </div>
                    <div className="mc-foot">
                      <AvatarStack users={m.participants} size={26} max={5} />
                      <small className="muted">{m.participants.length} attended</small>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
