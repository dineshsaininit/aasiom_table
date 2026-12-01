import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, FileText, FileImage, FileSpreadsheet, Presentation, FileVideo, FileAudio, FileArchive, File, FileType2 } from 'lucide-react';
import { initials, fileKind } from '../lib/format.js';
import { useApp } from '../lib/store.jsx';

export function Avatar({ user, size = 36, online, speaking, className = '' }) {
  const color = user?.color || '#10b981';
  return (
    <span
      className={`avatar ${speaking ? 'speaking' : ''} ${className}`}
      style={{ '--av': color, width: size, height: size, fontSize: Math.max(10, size * 0.38) }}
      title={user?.name}
    >
      {initials(user?.name)}
      {online !== undefined && <i className={`presence ${online ? 'on' : ''}`} />}
    </span>
  );
}

export function AvatarStack({ users = [], max = 4, size = 28 }) {
  const shown = users.slice(0, max);
  return (
    <span className="avatar-stack">
      {shown.map((u) => (
        <Avatar key={u.id} user={u} size={size} />
      ))}
      {users.length > max && (
        <span className="avatar more" style={{ width: size, height: size, fontSize: size * 0.36 }}>
          +{users.length - max}
        </span>
      )}
    </span>
  );
}

export function Modal({ title, subtitle, onClose, children, wide, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal glass ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <header className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  const navigate = useNavigate();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <button
          key={t.id}
          className={`toast glass ${t.kind}`}
          onClick={() => {
            if (t.conversationId) navigate(`/chat/${t.conversationId}`);
            dismissToast(t.id);
          }}
        >
          <span className="toast-dot" />
          <span>{t.message}</span>
        </button>
      ))}
    </div>
  );
}

const KIND_ICON = {
  image: FileImage,
  pdf: FileType2,
  doc: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  video: FileVideo,
  audio: FileAudio,
  archive: FileArchive,
  file: File,
};

export function FileIcon({ name, mime, size = 22 }) {
  const kind = fileKind(name, mime);
  const Icon = KIND_ICON[kind];
  return (
    <span className={`file-icon k-${kind}`} style={{ '--s': `${size * 2}px` }}>
      <Icon size={size} />
    </span>
  );
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="empty">
      {Icon && (
        <span className="empty-icon">
          <Icon size={28} />
        </span>
      )}
      <h4>{title}</h4>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

export const Spinner = ({ size = 18 }) => <span className="spinner" style={{ width: size, height: size }} />;

/** Inline-editable heading text. */
export function EditableText({ value, onSave, className = '', placeholder }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef(null);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);
  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v && v !== value) onSave(v);
    else setDraft(value);
  };
  if (!editing)
    return (
      <button className={`editable ${className}`} onClick={() => setEditing(true)} title="Click to rename">
        {value || placeholder}
      </button>
    );
  return (
    <input
      ref={ref}
      className={`editable-input ${className}`}
      value={draft}
      maxLength={140}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          setDraft(value);
          setEditing(false);
        }
      }}
    />
  );
}
