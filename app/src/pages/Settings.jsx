import { useState } from 'react';
import { LogOut, Save, KeyRound, Server, Palette, Info, Users } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, getServer, setServer } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { useCall } from '../lib/call.jsx';
import { AVATAR_COLORS } from '../lib/format.js';
import { Avatar, Spinner } from '../components/ui.jsx';

const ACCENTS = [
  ['emerald', 'Emerald', '#34d399'],
  ['mint', 'Mint', '#5eead4'],
  ['lime', 'Lime', '#a3e635'],
  ['forest', 'Forest', '#22c55e'],
];

export default function Settings() {
  const { user, setUser, logout, toast, config, connected } = useApp();
  const { inCall, hangUp } = useCall();
  const [profile, setProfile] = useState({ name: user.name, title: user.title, color: user.color });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [server, setServerInput] = useState(getServer());
  const [busy, setBusy] = useState('');
  const [accent, setAccent] = useState(document.documentElement.dataset.accent || 'emerald');

  const saveProfile = async (e) => {
    e.preventDefault();
    setBusy('profile');
    try {
      const d = await api('/me', { method: 'PATCH', body: profile });
      setUser(d.user);
      toast('Profile updated');
    } catch (err) {
      toast(err.message, 'error');
    }
    setBusy('');
  };

  const savePw = async (e) => {
    e.preventDefault();
    setBusy('pw');
    try {
      await api('/me', { method: 'PATCH', body: pw });
      setPw({ currentPassword: '', newPassword: '' });
      toast('Password changed');
    } catch (err) {
      toast(err.message, 'error');
    }
    setBusy('');
  };

  const pickAccent = (a) => {
    setAccent(a);
    document.documentElement.dataset.accent = a;
    localStorage.setItem('aasiom.accent', a);
  };

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <p className="eyebrow">Your account</p>
          <h1>Settings</h1>
        </div>
        <Link to="/members" className="btn ghost mobile-only">
          <Users size={17} /> Members
        </Link>
      </header>

      <div className="settings-grid">
        <form className="card glass" onSubmit={saveProfile}>
          <header className="card-head">
            <h3>Profile</h3>
          </header>
          <div className="profile-row">
            <Avatar user={{ ...user, ...profile }} size={72} />
            <div>
              <strong>{profile.name || user.name}</strong>
              <small className="muted">{user.email}</small>
              <span className="tag hl">{user.role === 'admin' ? 'Admin' : 'Member'}</span>
            </div>
          </div>
          <label className="field">
            <span>Name</span>
            <input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} required />
          </label>
          <label className="field">
            <span>Job title</span>
            <input value={profile.title} onChange={(e) => setProfile({ ...profile, title: e.target.value })} placeholder="What do you do?" />
          </label>
          <div className="field">
            <span>Avatar colour</span>
            <div className="swatches">
              {AVATAR_COLORS.map((c) => (
                <button type="button" key={c} className={`swatch ${profile.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setProfile({ ...profile, color: c })} aria-label={c} />
              ))}
            </div>
          </div>
          <button className="btn primary" disabled={busy === 'profile'}>
            {busy === 'profile' ? <Spinner /> : <><Save size={16} /> Save profile</>}
          </button>
        </form>

        <div className="stack">
          <form className="card glass" onSubmit={savePw}>
            <header className="card-head">
              <h3>
                <KeyRound size={17} /> Password
              </h3>
            </header>
            <label className="field">
              <span>Current password</span>
              <input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required autoComplete="current-password" />
            </label>
            <label className="field">
              <span>New password</span>
              <input type="password" minLength={6} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required autoComplete="new-password" />
            </label>
            <button className="btn ghost" disabled={busy === 'pw'}>
              Change password
            </button>
          </form>

          <section className="card glass">
            <header className="card-head">
              <h3>
                <Palette size={17} /> Theme accent
              </h3>
            </header>
            <div className="accent-row">
              {ACCENTS.map(([k, label, c]) => (
                <button key={k} className={`accent-opt ${accent === k ? 'on' : ''}`} onClick={() => pickAccent(k)}>
                  <i style={{ background: c }} />
                  {label}
                </button>
              ))}
            </div>
          </section>

          <section className="card glass">
            <header className="card-head">
              <h3>
                <Server size={17} /> Connection
              </h3>
              <span className={`tag ${connected ? 'online' : 'danger'}`}>{connected ? '● Connected' : 'Offline'}</span>
            </header>
            <label className="field">
              <span>Server address</span>
              <input value={server} onChange={(e) => setServerInput(e.target.value)} />
            </label>
            <button
              className="btn ghost"
              onClick={() => {
                setServer(server);
                location.reload();
              }}
            >
              Save & reconnect
            </button>
            <p className="tiny muted">
              <Info size={12} /> Transcription: {config.transcription === 'server' ? 'server-side Whisper (all devices)' : "on-device speech recognition where supported. Set TRANSCRIBE_API_KEY on the server for every device."}
            </p>
          </section>

          <button
            className="btn danger-ghost block"
            onClick={() => {
              if (inCall) hangUp();
              logout();
            }}
          >
            <LogOut size={17} /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
