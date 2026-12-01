import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserPlus, Search, MessageCircle, Shield, ShieldOff, KeyRound, UserX, UserCheck, Copy, RefreshCw, Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { AVATAR_COLORS, timeAgo } from '../lib/format.js';
import { Avatar, Empty, Modal, Spinner } from '../components/ui.jsx';

const genPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const arr = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
};

export default function Members() {
  const { user, users, online, toast } = useApp();
  const navigate = useNavigate();
  const isAdmin = user.role === 'admin';
  const [q, setQ] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [showInactive, setShowInactive] = useState(false);

  const list = users.filter(
    (u) => (showInactive || u.active) && [u.name, u.email, u.title].join(' ').toLowerCase().includes(q.toLowerCase())
  );
  const sorted = [...list].sort((a, b) => Number(online.has(b.id)) - Number(online.has(a.id)) || a.name.localeCompare(b.name));

  const message = async (id) => {
    const { conversation } = await api('/conversations/direct', { method: 'POST', body: { userId: id } });
    navigate(`/chat/${conversation.id}`);
  };

  const patch = async (u, body, msg) => {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body });
      toast(msg);
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="page members">
      <header className="page-head">
        <div>
          <p className="eyebrow">Directory</p>
          <h1>Members</h1>
          <p className="muted">
            {users.filter((u) => u.active).length} members · {online.size} online now
          </p>
        </div>
        {isAdmin && (
          <button className="btn primary" onClick={() => setAddOpen(true)}>
            <UserPlus size={18} /> Add member
          </button>
        )}
      </header>

      <div className="toolbar">
        <div className="search grow">
          <Search size={16} />
          <input placeholder="Search by name, email or role" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {isAdmin && (
          <label className="switch-label">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            <span className="switch" /> Show deactivated
          </label>
        )}
      </div>

      {sorted.length === 0 ? (
        <Empty icon={Users} title="No members found" />
      ) : (
        <div className="member-grid">
          {sorted.map((u) => (
            <article key={u.id} className={`member-card glass ${u.active ? '' : 'inactive'}`}>
              <div className="mcard-top" style={{ '--av': u.color }}>
                <Avatar user={u} size={64} online={online.has(u.id)} />
              </div>
              <h3>
                {u.name} {u.id === user.id && <small className="muted">(you)</small>}
              </h3>
              <p className="muted">{u.title || 'Member'}</p>
              <div className="row gap-sm center-row wrap">
                {u.role === 'admin' && (
                  <span className="tag hl">
                    <Shield size={11} /> Admin
                  </span>
                )}
                {!u.active && <span className="tag danger">Deactivated</span>}
                <span className={`tag ${online.has(u.id) ? 'online' : ''}`}>{online.has(u.id) ? '● Online' : u.lastSeen ? `Seen ${timeAgo(u.lastSeen)}` : 'Offline'}</span>
              </div>
              {isAdmin && <small className="muted email">{u.email}</small>}
              <div className="mcard-actions">
                {u.id !== user.id && u.active && (
                  <button className="btn ghost sm" onClick={() => message(u.id)}>
                    <MessageCircle size={15} /> Message
                  </button>
                )}
                {isAdmin && u.id !== user.id && (
                  <>
                    <button
                      className="icon-btn ghost sm"
                      title={u.role === 'admin' ? 'Remove admin' : 'Make admin'}
                      onClick={() => patch(u, { role: u.role === 'admin' ? 'member' : 'admin' }, u.role === 'admin' ? `${u.name} is now a member` : `${u.name} is now an admin`)}
                    >
                      {u.role === 'admin' ? <ShieldOff size={15} /> : <Shield size={15} />}
                    </button>
                    <button className="icon-btn ghost sm" title="Reset password" onClick={() => setResetFor(u)}>
                      <KeyRound size={15} />
                    </button>
                    <button
                      className={`icon-btn ghost sm ${u.active ? 'danger' : ''}`}
                      title={u.active ? 'Deactivate' : 'Reactivate'}
                      onClick={() => {
                        if (u.active && !confirm(`Deactivate ${u.name}? They will be signed out and can no longer log in.`)) return;
                        patch(u, { active: !u.active }, u.active ? `${u.name} was deactivated` : `${u.name} was reactivated`);
                      }}
                    >
                      {u.active ? <UserX size={15} /> : <UserCheck size={15} />}
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {addOpen && <AddMemberModal onClose={() => setAddOpen(false)} />}
      {resetFor && <ResetPasswordModal member={resetFor} onClose={() => setResetFor(null)} />}
    </div>
  );
}

function AddMemberModal({ onClose }) {
  const { toast } = useApp();
  const [form, setForm] = useState({ name: '', email: '', title: '', role: 'member', password: genPassword(), color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] });
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { user } = await api('/users', { method: 'POST', body: form });
      setCreated(user);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const credentials = created ? `Aasiom Table login\nEmail: ${created.email}\nPassword: ${form.password}` : '';

  if (created)
    return (
      <Modal title="Member added 🎉" subtitle="Share these sign-in details with them. They can change the password in Settings." onClose={onClose}>
        <div className="cred-box">
          <Avatar user={created} size={52} />
          <pre className="mono">{credentials}</pre>
        </div>
        <button
          className="btn primary block"
          onClick={() => {
            navigator.clipboard.writeText(credentials);
            toast('Copied to clipboard');
          }}
        >
          <Copy size={16} /> Copy login details
        </button>
      </Modal>
    );

  return (
    <Modal title="Add a member" subtitle="They'll join The Table group chat automatically." onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label className="field">
          <span>Full name</span>
          <input required value={form.name} onChange={set('name')} placeholder="Priya Sharma" autoFocus />
        </label>
        <label className="field">
          <span>Email</span>
          <input required type="email" value={form.email} onChange={set('email')} placeholder="priya@company.com" />
        </label>
        <label className="field">
          <span>Job title</span>
          <input value={form.title} onChange={set('title')} placeholder="Product designer" />
        </label>
        <label className="field">
          <span>Role</span>
          <select value={form.role} onChange={set('role')}>
            <option value="member">Member</option>
            <option value="admin">Admin — can add & manage members</option>
          </select>
        </label>
        <label className="field span-2">
          <span>Temporary password</span>
          <div className="input-icon">
            <KeyRound size={16} />
            <input required minLength={6} value={form.password} onChange={set('password')} className="mono" />
            <button type="button" className="icon-btn ghost sm" onClick={() => setForm((f) => ({ ...f, password: genPassword() }))} title="Generate">
              <RefreshCw size={15} />
            </button>
          </div>
        </label>
        <div className="field span-2">
          <span>Avatar colour</span>
          <div className="swatches">
            {AVATAR_COLORS.map((c) => (
              <button type="button" key={c} className={`swatch ${form.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setForm((f) => ({ ...f, color: c }))} aria-label={c} />
            ))}
          </div>
        </div>
        <button className="btn primary block span-2" disabled={busy}>
          {busy ? <Spinner /> : <><UserPlus size={17} /> Add member</>}
        </button>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ member, onClose }) {
  const { toast } = useApp();
  const [password, setPassword] = useState(genPassword());
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/users/${member.id}`, { method: 'PATCH', body: { password } });
      await navigator.clipboard.writeText(password).catch(() => {});
      toast(`Password reset for ${member.name} — copied to clipboard`);
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Reset password · ${member.name}`}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || password.length < 6} onClick={save}>
          Set new password
        </button>
      }
    >
      <label className="field">
        <span>New password</span>
        <div className="input-icon">
          <KeyRound size={16} />
          <input value={password} onChange={(e) => setPassword(e.target.value)} className="mono" />
          <button type="button" className="icon-btn ghost sm" onClick={() => setPassword(genPassword())} title="Generate">
            <RefreshCw size={15} />
          </button>
        </div>
      </label>
    </Modal>
  );
}
