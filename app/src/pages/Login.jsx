import { useState } from 'react';
import { Mail, Lock, Server, ArrowRight, Eye, EyeOff, MessagesSquare, Video, ScrollText, FolderOpen } from 'lucide-react';
import { useApp } from '../lib/store.jsx';
import { getServer, setServer } from '../lib/api.js';
import { Logo } from '../components/Nav.jsx';
import RoundTable from '../components/RoundTable.jsx';
import { Spinner } from '../components/ui.jsx';

const DEMO = [
  { id: 1, name: 'Aarav Mehta', color: '#10b981' },
  { id: 2, name: 'Sara Khan', color: '#a3e635' },
  { id: 3, name: 'Rohan Das', color: '#14b8a6' },
  { id: 4, name: 'Neha Iyer', color: '#f59e0b' },
  { id: 5, name: 'Kabir Singh', color: '#22c55e' },
];

export default function Login() {
  const { login } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServerInput] = useState(getServer());
  const [showServer, setShowServer] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setServer(server);
      await login(email, password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <div className="drag-region titlebar" />
      <section className="login-hero">
        <Logo />
        <div className="login-visual">
          <RoundTable people={DEMO} live startedAt={new Date(Date.now() - 1000 * 60 * 23)} size={340} />
        </div>
        <h1>
          Where your team <span className="grad-text">gathers.</span>
        </h1>
        <p className="muted">Chats, shared documents and face-to-face meetings at one table. Every discussion is transcribed and saved, so nothing gets lost.</p>
        <ul className="feature-chips">
          <li>
            <MessagesSquare size={15} /> Group & private chat
          </li>
          <li>
            <Video size={15} /> Video + screen share
          </li>
          <li>
            <ScrollText size={15} /> Auto transcripts
          </li>
          <li>
            <FolderOpen size={15} /> Shared documents
          </li>
        </ul>
      </section>

      <section className="login-panel">
        <form className="login-card glass" onSubmit={submit}>
          <div className="login-card-logo">
            <Logo small />
          </div>
          <h2>Welcome back</h2>
          <p className="muted">Sign in with the account your admin created for you.</p>

          <label className="field">
            <span>Email</span>
            <div className="input-icon">
              <Mail size={17} />
              <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
            </div>
          </label>
          <label className="field">
            <span>Password</span>
            <div className="input-icon">
              <Lock size={17} />
              <input type={showPw ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
              <button type="button" className="icon-btn ghost" onClick={() => setShowPw((s) => !s)} aria-label="Show password">
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          {showServer ? (
            <label className="field">
              <span>Server address</span>
              <div className="input-icon">
                <Server size={17} />
                <input value={server} onChange={(e) => setServerInput(e.target.value)} placeholder="https://table.yourcompany.com" />
              </div>
            </label>
          ) : (
            <button type="button" className="link-btn" onClick={() => setShowServer(true)}>
              <Server size={14} /> Server: {server.replace(/^https?:\/\//, '')}
            </button>
          )}

          {error && <div className="form-error">{error}</div>}

          <button className="btn primary lg block" disabled={busy}>
            {busy ? <Spinner /> : <>Take your seat <ArrowRight size={18} /></>}
          </button>
          <p className="tiny muted center">Accounts are created by your workspace admin.</p>
        </form>
      </section>
    </div>
  );
}
