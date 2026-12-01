import { NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, MessagesSquare, FolderOpen, ScrollText, Users, Settings, Wifi, WifiOff, Mic, MicOff, PhoneOff, Maximize2 } from 'lucide-react';
import { useApp } from '../lib/store.jsx';
import { useCall } from '../lib/call.jsx';
import { stopwatch } from '../lib/format.js';
import { Avatar } from './ui.jsx';
import JoinTableButton from './JoinTableButton.jsx';
import { useEffect, useState } from 'react';

export function Logo({ small }) {
  return (
    <div className={`logo ${small ? 'small' : ''}`}>
      <img src="./icon.svg" alt="" />
      <span>
        aasiom<em>table</em>
      </span>
    </div>
  );
}

const LINKS = [
  { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
  { to: '/chat', label: 'Chats', icon: MessagesSquare, badge: 'unread' },
  { to: '/documents', label: 'Documents', icon: FolderOpen },
  { to: '/discussions', label: 'Meeting Discussions', short: 'Meetings', icon: ScrollText },
  { to: '/members', label: 'Members', icon: Users },
];

export function Sidebar() {
  const { user, unreadTotal, connected, online } = useApp();
  return (
    <aside className="sidebar">
      <div className="drag-region sidebar-drag" />
      <Logo />
      <JoinTableButton />
      <nav className="nav">
        <span className="nav-label">Workspace</span>
        {LINKS.map(({ to, label, icon: Icon, end, badge }) => (
          <NavLink key={to} to={to} end={end} className="nav-link">
            <Icon size={19} />
            <span>{label}</span>
            {badge === 'unread' && unreadTotal > 0 && <b className="badge">{unreadTotal > 99 ? '99+' : unreadTotal}</b>}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-foot">
        <div className={`conn ${connected ? 'ok' : ''}`}>
          {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
          {connected ? `${online.size} online` : 'Reconnecting…'}
        </div>
        <NavLink to="/settings" className="me-card">
          <Avatar user={user} size={38} online={connected} />
          <span>
            <strong>{user.name}</strong>
            <small>{user.role === 'admin' ? 'Admin' : user.title || 'Member'}</small>
          </span>
          <Settings size={17} className="muted" />
        </NavLink>
      </div>
    </aside>
  );
}

export function MobileNav() {
  const { unreadTotal } = useApp();
  const items = [LINKS[0], LINKS[1], null, LINKS[2], LINKS[3]];
  return (
    <nav className="mobile-nav glass">
      {items.map((l, i) =>
        l ? (
          <NavLink key={l.to} to={l.to} end={l.end} className="mnav-link">
            <l.icon size={21} />
            <span>{l.short || l.label}</span>
            {l.badge === 'unread' && unreadTotal > 0 && <b className="badge">{unreadTotal}</b>}
          </NavLink>
        ) : (
          <JoinTableButton key={i} fab />
        )
      )}
    </nav>
  );
}

/** Floating mini-controller while you're seated at the table but browsing elsewhere. */
export function CallPill() {
  const { inCall, meeting, local, toggleMic, hangUp, peers } = useCall();
  const navigate = useNavigate();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!inCall) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [inCall]);
  if (!inCall || !meeting) return null;
  const elapsed = (Date.now() - new Date(meeting.startedAt).getTime()) / 1000;
  return (
    <div className="call-pill glass">
      <button className="cp-main" onClick={() => navigate('/table')}>
        <span className="rt-live">
          <i />
        </span>
        <span>
          <strong>{meeting.title}</strong>
          <small className="mono">
            {stopwatch(elapsed)} · {Object.keys(peers).length + 1} seated
          </small>
        </span>
        <Maximize2 size={15} />
      </button>
      <button className={`round-btn sm ${local.mic ? '' : 'off'}`} onClick={toggleMic} aria-label="Toggle microphone">
        {local.mic ? <Mic size={16} /> : <MicOff size={16} />}
      </button>
      <button className="round-btn sm danger" onClick={() => hangUp()} aria-label="Leave the table">
        <PhoneOff size={16} />
      </button>
    </div>
  );
}
