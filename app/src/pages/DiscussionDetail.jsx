import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Trash2, Clock, Users, Star, MessageSquareText, Mic, Plus, Check, Sparkles, Search, StickyNote, BarChart3, ListChecks, ScrollText } from 'lucide-react';
import { api, saveTextFile } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { clock, duration, fullDate } from '../lib/format.js';
import { Avatar, EditableText, Empty, Spinner } from '../components/ui.jsx';

const STOP = new Set(
  'the a an and or but if then so to of in on at for with from by as is are was were be been being it its this that these those i you he she we they me him her us them my your our their what which who whom whose when where why how all any both each few more most other some such no nor not only own same than too very can will just dont should now im ive its thats yeah okay ok um uh like going get got gonna do does did have has had there here also about would could really know think one yes well right lets let see want need make'.split(' ')
);

export default function DiscussionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, socket, toast } = useApp();
  const [m, setM] = useState(null);
  const [tab, setTab] = useState('timeline');
  const [error, setError] = useState('');

  const load = () =>
    api(`/meetings/${id}`)
      .then((d) => setM(d.meeting))
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow a live meeting in real time.
  useEffect(() => {
    if (!socket) return;
    const onEntry = (e) => e.meetingId === Number(id) && setM((x) => (x && !x.entries.some((y) => y.id === e.id) ? { ...x, entries: [...x.entries, e] } : x));
    const onEnded = ({ meetingId }) => meetingId === Number(id) && load();
    const onRenamed = ({ meetingId, title }) => meetingId === Number(id) && setM((x) => x && { ...x, title });
    socket.on('table:entry', onEntry);
    socket.on('meeting:ended', onEnded);
    socket.on('table:renamed', onRenamed);
    return () => {
      socket.off('table:entry', onEntry);
      socket.off('meeting:ended', onEnded);
      socket.off('table:renamed', onRenamed);
    };
  }, [socket, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error)
    return (
      <div className="page">
        <Empty title="Couldn't open this meeting">{error}</Empty>
      </div>
    );
  if (!m)
    return (
      <div className="page center pad">
        <Spinner />
      </div>
    );

  const secs = ((m.endedAt ? new Date(m.endedAt) : new Date()) - new Date(m.startedAt)) / 1000;
  const counts = {
    speech: m.entries.filter((e) => e.kind === 'speech').length,
    chat: m.entries.filter((e) => e.kind === 'chat').length,
    highlight: m.entries.filter((e) => e.kind === 'highlight').length,
  };

  const rename = async (title) => {
    await api(`/meetings/${m.id}`, { method: 'PATCH', body: { title } });
    setM({ ...m, title });
  };

  const exportTxt = () => {
    const lines = [
      `${m.title}`,
      `${fullDate(m.startedAt)} · ${duration(secs)}`,
      `Participants: ${m.participants.map((p) => p.name).join(', ')}`,
      '',
      '── Action items ──',
      ...(m.actions.length ? m.actions.map((a) => `[${a.done ? 'x' : ' '}] ${a.text}`) : ['(none)']),
      '',
      '── Notes ──',
      m.notes || '(none)',
      '',
      '── Full record ──',
      ...m.entries.map((e) => {
        const t = clock(e.createdAt);
        if (e.kind === 'event') return `[${t}] — ${e.body} —`;
        const tag = e.kind === 'chat' ? ' (chat)' : e.kind === 'highlight' ? ' ★ HIGHLIGHT' : '';
        return `[${t}] ${e.user?.name || 'Someone'}${tag}: ${e.body}`;
      }),
    ];
    const safe = m.title.replace(/[^\w\- ]+/g, '').trim() || 'meeting';
    saveTextFile(`${safe}.txt`, lines.join('\n')).catch((e) => toast(e.message, 'error'));
  };

  const remove = async () => {
    if (!confirm('Delete this meeting record permanently?')) return;
    try {
      await api(`/meetings/${m.id}`, { method: 'DELETE' });
      navigate('/discussions');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const TABS = [
    ['timeline', 'Timeline', ScrollText],
    ['actions', `Action items${m.actions.length ? ` · ${m.actions.length}` : ''}`, ListChecks],
    ['notes', 'Notes', StickyNote],
    ['insights', 'Insights', BarChart3],
    ['people', 'People', Users],
  ];

  return (
    <div className="page detail">
      <Link to="/discussions" className="btn ghost sm back">
        <ArrowLeft size={16} /> Meeting Discussions
      </Link>
      <header className="detail-head glass">
        <div className="grow">
          <div className="row gap-sm wrap">
            {m.status === 'live' ? <span className="chip live sm">● LIVE NOW</span> : <span className="chip sm">Saved meeting</span>}
            <small className="muted">
              <Clock size={12} /> {fullDate(m.startedAt)} · {duration(secs)} {m.startedBy && `· started by ${m.startedBy}`}
            </small>
          </div>
          <EditableText value={m.title} onSave={rename} className="detail-title" />
          <div className="detail-kpis">
            <span>
              <Users size={15} /> {m.participants.length} attended
            </span>
            <span>
              <Mic size={15} /> {counts.speech} spoken lines
            </span>
            <span>
              <MessageSquareText size={15} /> {counts.chat} chat messages
            </span>
            <span>
              <Star size={15} /> {counts.highlight} highlights
            </span>
          </div>
        </div>
        <div className="detail-actions">
          <button className="btn ghost" onClick={exportTxt}>
            <Download size={17} /> Export
          </button>
          {user.role === 'admin' && m.status !== 'live' && (
            <button className="icon-btn ghost danger" onClick={remove} aria-label="Delete meeting">
              <Trash2 size={17} />
            </button>
          )}
        </div>
      </header>

      <nav className="tabs scroll-x">
        {TABS.map(([k, label, Icon]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </nav>

      {tab === 'timeline' && <Timeline entries={m.entries} />}
      {tab === 'actions' && <Actions meeting={m} setM={setM} />}
      {tab === 'notes' && <Notes meeting={m} />}
      {tab === 'insights' && <Insights meeting={m} secs={secs} />}
      {tab === 'people' && (
        <ul className="people-cards">
          {m.participants.map((p) => (
            <li key={p.id} className="glass">
              <Avatar user={p} size={46} />
              <div>
                <strong>{p.name}</strong>
                <small className="muted">{p.title || 'Member'}</small>
                <small className="muted">
                  Joined {clock(p.joinedAt)}
                  {p.leftAt && ` · left ${clock(p.leftAt)}`}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Timeline({ entries }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const end = useRef(null);
  const shown = entries.filter((e) => (filter === 'all' || e.kind === filter) && (!q || e.body.toLowerCase().includes(q.toLowerCase())));

  if (!entries.length)
    return (
      <Empty icon={ScrollText} title="Nothing was recorded">
        No speech, chat or highlights were captured in this meeting.
      </Empty>
    );

  const mark = (text) => {
    if (!q) return text;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return text;
    return (
      <>
        {text.slice(0, i)}
        <mark>{text.slice(i, i + q.length)}</mark>
        {text.slice(i + q.length)}
      </>
    );
  };

  return (
    <section className="timeline-wrap">
      <div className="toolbar">
        <div className="chips scroll-x">
          {[
            ['all', 'Everything'],
            ['speech', 'Spoken'],
            ['chat', 'Chat'],
            ['highlight', 'Highlights'],
            ['event', 'Joins & leaves'],
          ].map(([k, l]) => (
            <button key={k} className={`chip-btn ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
        <div className="search">
          <Search size={15} />
          <input placeholder="Find in transcript" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <ol className="timeline">
        {shown.map((e) =>
          e.kind === 'event' ? (
            <li key={e.id} className="tl-event">
              <span>
                {e.body} · {clock(e.createdAt)}
              </span>
            </li>
          ) : (
            <li key={e.id} className={`tl-item k-${e.kind}`}>
              <time className="mono">{clock(e.createdAt)}</time>
              <span className="tl-dot" />
              <div className="tl-card">
                <div className="tl-meta">
                  <Avatar user={e.user} size={24} />
                  <b>{e.user?.name || 'Someone'}</b>
                  {e.kind === 'chat' && <span className="tag">chat</span>}
                  {e.kind === 'highlight' && (
                    <span className="tag hl">
                      <Star size={11} /> highlight
                    </span>
                  )}
                </div>
                <p>{mark(e.body)}</p>
              </div>
            </li>
          )
        )}
        <li ref={end} />
      </ol>
    </section>
  );
}

function Actions({ meeting, setM }) {
  const { toast } = useApp();
  const [text, setText] = useState('');
  const update = (actions) => setM((m) => ({ ...m, actions }));

  const add = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      const { action } = await api(`/meetings/${meeting.id}/actions`, { method: 'POST', body: { text } });
      update([...meeting.actions, action]);
      setText('');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  const toggle = (a) => {
    update(meeting.actions.map((x) => (x.id === a.id ? { ...x, done: !x.done } : x)));
    api(`/actions/${a.id}`, { method: 'PATCH', body: { done: !a.done } });
  };
  const del = (a) => {
    update(meeting.actions.filter((x) => x.id !== a.id));
    api(`/actions/${a.id}`, { method: 'DELETE' });
  };
  const done = meeting.actions.filter((a) => a.done).length;

  return (
    <section className="card glass">
      {meeting.actions.length > 0 && (
        <div className="progress-row">
          <div className="progress">
            <i style={{ width: `${(done / meeting.actions.length) * 100}%` }} />
          </div>
          <small className="muted">
            {done}/{meeting.actions.length} done
          </small>
        </div>
      )}
      <form className="composer-inline" onSubmit={add}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add an action item…" />
        <button className="icon-btn primary" aria-label="Add">
          <Plus size={16} />
        </button>
      </form>
      {meeting.actions.length === 0 ? (
        <Empty title="No action items">
          {meeting.status === 'live' ? 'When the meeting ends, likely to-dos are detected from what was said.' : 'Add follow-ups above so nothing slips.'}
        </Empty>
      ) : (
        <ul className="actions">
          {meeting.actions.map((a) => (
            <li key={a.id} className={a.done ? 'done' : ''}>
              <button className={`check ${a.done ? 'on' : ''}`} onClick={() => toggle(a)} aria-label="Toggle done">
                {a.done && <Check size={14} />}
              </button>
              <span className="grow">{a.text}</span>
              {a.auto && (
                <span className="tag" title="Detected automatically from the transcript">
                  <Sparkles size={11} /> auto
                </span>
              )}
              <button className="icon-btn ghost sm" onClick={() => del(a)} aria-label="Delete">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Notes({ meeting }) {
  const [notes, setNotes] = useState(meeting.notes || '');
  const [state, setState] = useState('saved');
  const timer = useRef(null);
  const onChange = (v) => {
    setNotes(v);
    setState('typing');
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState('saving');
      await api(`/meetings/${meeting.id}`, { method: 'PATCH', body: { notes: v } }).catch(() => setState('error'));
      setState('saved');
    }, 800);
  };
  return (
    <section className="card glass notes">
      <header className="card-head">
        <h3>
          <StickyNote size={18} /> Shared meeting notes
        </h3>
        <small className="muted">{state === 'saved' ? '✓ Saved' : state === 'saving' ? 'Saving…' : state === 'error' ? 'Could not save' : 'Editing…'}</small>
      </header>
      <textarea value={notes} onChange={(e) => onChange(e.target.value)} placeholder="Summary, decisions, links… Everyone in the workspace can read and edit these notes." />
    </section>
  );
}

function Insights({ meeting, secs }) {
  const data = useMemo(() => {
    const byUser = new Map();
    const words = new Map();
    let totalWords = 0;
    for (const e of meeting.entries) {
      if (!e.user || e.kind === 'event') continue;
      const rec = byUser.get(e.user.id) || { user: e.user, words: 0, chats: 0, highlights: 0 };
      const ws = e.body.toLowerCase().match(/[a-zÀ-ɏऀ-ॿ']+/g) || [];
      if (e.kind === 'speech') {
        rec.words += ws.length;
        totalWords += ws.length;
      }
      if (e.kind === 'chat') rec.chats++;
      if (e.kind === 'highlight') rec.highlights++;
      byUser.set(e.user.id, rec);
      for (const w of ws) {
        const clean = w.replace(/'/g, '');
        if (clean.length > 3 && !STOP.has(clean)) words.set(clean, (words.get(clean) || 0) + 1);
      }
    }
    const people = [...byUser.values()].sort((a, b) => b.words - a.words || b.chats - a.chats);
    const keywords = [...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
    return { people, keywords, totalWords };
  }, [meeting.entries]);

  const maxWords = Math.max(1, ...data.people.map((p) => p.words));
  const maxKw = Math.max(1, ...data.keywords.map((k) => k[1]));

  return (
    <div className="insights">
      <section className="stats">
        <div className="stat glass">
          <span className="stat-icon">
            <Clock size={20} />
          </span>
          <span>
            <strong className="mono">{duration(secs)}</strong>
            <small>Duration</small>
          </span>
        </div>
        <div className="stat glass">
          <span className="stat-icon">
            <Mic size={20} />
          </span>
          <span>
            <strong className="mono">{data.totalWords}</strong>
            <small>Words spoken</small>
          </span>
        </div>
        <div className="stat glass">
          <span className="stat-icon">
            <Users size={20} />
          </span>
          <span>
            <strong className="mono">{meeting.participants.length}</strong>
            <small>Attendees</small>
          </span>
        </div>
        <div className="stat glass">
          <span className="stat-icon">
            <ListChecks size={20} />
          </span>
          <span>
            <strong className="mono">{meeting.actions.length}</strong>
            <small>Action items</small>
          </span>
        </div>
      </section>
      <div className="dash-grid">
        <section className="card glass">
          <header className="card-head">
            <h3>
              <BarChart3 size={18} /> Talk share
            </h3>
          </header>
          {data.people.length === 0 ? (
            <Empty title="No contributions recorded" />
          ) : (
            <ul className="bars">
              {data.people.map((p) => (
                <li key={p.user.id}>
                  <Avatar user={p.user} size={28} />
                  <div className="grow">
                    <div className="row between">
                      <b>{p.user.name}</b>
                      <small className="muted">
                        {data.totalWords ? Math.round((p.words / data.totalWords) * 100) : 0}% · {p.words} words · {p.chats} chats
                      </small>
                    </div>
                    <div className="bar">
                      <i style={{ width: `${(p.words / maxWords) * 100}%`, background: p.user.color }} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card glass">
          <header className="card-head">
            <h3>
              <Sparkles size={18} /> Key topics
            </h3>
          </header>
          {data.keywords.length === 0 ? (
            <Empty title="Not enough words yet" />
          ) : (
            <div className="kw-cloud">
              {data.keywords.map(([w, n]) => (
                <span key={w} style={{ '--w': 0.8 + (n / maxKw) * 0.9, opacity: 0.55 + (n / maxKw) * 0.45 }}>
                  {w}
                  <small>{n}</small>
                </span>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
