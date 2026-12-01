import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, UploadCloud, Download, Trash2, Eye, FolderOpen, LayoutGrid, List } from 'lucide-react';
import { api, downloadDoc, fetchDocBlob } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { fileKind, fileSize, fullDate, timeAgo } from '../lib/format.js';
import { Avatar, Empty, FileIcon, Modal, Spinner } from '../components/ui.jsx';

const FILTERS = [
  ['all', 'All'],
  ['pdf', 'PDF'],
  ['doc', 'Docs'],
  ['sheet', 'Sheets'],
  ['slides', 'Slides'],
  ['image', 'Images'],
  ['other', 'Other'],
];

export default function Documents() {
  const { user, socket, toast, config } = useApp();
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState(localStorage.getItem('aasiom.docView') || 'grid');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [dropped, setDropped] = useState(null);

  const load = () =>
    api('/documents')
      .then((d) => setDocs(d.documents))
      .catch((e) => toast(e.message, 'error'))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!socket) return;
    const reload = () => load();
    socket.on('document:new', reload);
    socket.on('document:deleted', reload);
    return () => {
      socket.off('document:new', reload);
      socket.off('document:deleted', reload);
    };
  }, [socket]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const s = search.toLowerCase();
    return docs.filter((d) => {
      const k = fileKind(d.name, d.mime);
      const kindOk = filter === 'all' || k === filter || (filter === 'other' && !['pdf', 'doc', 'sheet', 'slides', 'image'].includes(k));
      return kindOk && (d.name.toLowerCase().includes(s) || d.description.toLowerCase().includes(s) || d.uploader?.name.toLowerCase().includes(s));
    });
  }, [docs, search, filter]);

  const remove = async (d) => {
    if (!confirm(`Delete “${d.name}” for everyone?`)) return;
    try {
      await api(`/documents/${d.id}`, { method: 'DELETE' });
      setDocs((ds) => ds.filter((x) => x.id !== d.id));
      toast('Document deleted');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const download = (d) => downloadDoc(d).catch((e) => toast(e.message, 'error'));
  const totalSize = docs.reduce((n, d) => n + d.size, 0);

  return (
    <div
      className="page docs-page"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget) || setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) {
          setDropped([...e.dataTransfer.files]);
          setUploadOpen(true);
        }
      }}
    >
      <header className="page-head">
        <div>
          <p className="eyebrow">Shared library</p>
          <h1>Documents</h1>
          <p className="muted">
            {docs.length} files · {fileSize(totalSize)} · up to {config.maxDocMb} MB each
          </p>
        </div>
        <button className="btn primary" onClick={() => setUploadOpen(true)}>
          <UploadCloud size={18} /> Upload
        </button>
      </header>

      <div className="toolbar">
        <div className="search grow">
          <Search size={16} />
          <input placeholder="Search by name, description or uploader" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="chips scroll-x">
          {FILTERS.map(([k, label]) => (
            <button key={k} className={`chip-btn ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="segmented icon desktop-only">
          {[
            ['grid', LayoutGrid],
            ['list', List],
          ].map(([v, Icon]) => (
            <button
              key={v}
              className={view === v ? 'on' : ''}
              onClick={() => {
                setView(v);
                localStorage.setItem('aasiom.docView', v);
              }}
              aria-label={v}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : shown.length === 0 ? (
        <Empty icon={FolderOpen} title={docs.length ? 'Nothing matches' : 'No documents yet'}>
          {docs.length ? 'Try another search or filter.' : 'Upload files here or drop them into any chat. Drag & drop works too.'}
        </Empty>
      ) : (
        <div className={view === 'grid' ? 'doc-grid' : 'doc-list'}>
          {shown.map((d) => (
            <article key={d.id} className="doc-card glass">
              <button className="doc-thumb" onClick={() => setPreview(d)}>
                <FileIcon name={d.name} mime={d.mime} size={view === 'grid' ? 30 : 20} />
              </button>
              <div className="doc-info">
                <strong className="ellipsis" title={d.name}>
                  {d.name}
                </strong>
                {d.description && <p className="muted clamp-2">{d.description}</p>}
                <small className="muted">
                  {fileSize(d.size)} · <span title={fullDate(d.createdAt)}>{timeAgo(d.createdAt)}</span>
                </small>
              </div>
              <div className="doc-meta">
                <span className="doc-by">
                  <Avatar user={d.uploader} size={22} />
                  <small>{d.uploader?.name || 'Unknown'}</small>
                </span>
                <span className={`tag ${d.conversationId ? '' : 'lib'}`}>{d.source}</span>
              </div>
              <div className="doc-actions">
                <button className="icon-btn ghost sm" onClick={() => setPreview(d)} aria-label="Preview">
                  <Eye size={16} />
                </button>
                <button className="icon-btn ghost sm" onClick={() => download(d)} aria-label="Download">
                  <Download size={16} />
                </button>
                {(d.uploader?.id === user.id || user.role === 'admin') && (
                  <button className="icon-btn ghost sm danger" onClick={() => remove(d)} aria-label="Delete">
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {dragging && (
        <div className="drop-overlay page-drop">
          <UploadCloud size={52} />
          <strong>Drop files to add them to the library</strong>
        </div>
      )}
      {uploadOpen && (
        <UploadModal
          initial={dropped}
          onClose={() => {
            setUploadOpen(false);
            setDropped(null);
          }}
          onDone={load}
        />
      )}
      {preview && <PreviewModal doc={preview} onClose={() => setPreview(null)} onDownload={() => download(preview)} />}
    </div>
  );
}

function UploadModal({ initial, onClose, onDone }) {
  const { toast, config } = useApp();
  const [files, setFiles] = useState(initial || []);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  const submit = async () => {
    setBusy(true);
    let ok = 0;
    for (const f of files) {
      if (f.size > config.maxDocMb * 1024 * 1024) {
        toast(`${f.name} is larger than ${config.maxDocMb} MB.`, 'error');
        continue;
      }
      const form = new FormData();
      form.append('file', f);
      form.append('description', description);
      try {
        await api('/documents', { method: 'POST', form });
        ok++;
      } catch (e) {
        toast(`${f.name}: ${e.message}`, 'error');
      }
    }
    setBusy(false);
    if (ok) toast(`${ok} file${ok > 1 ? 's' : ''} shared with everyone`);
    onDone();
    onClose();
  };

  return (
    <Modal
      title="Share documents"
      subtitle="Files uploaded here are visible to every member."
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!files.length || busy} onClick={submit}>
          {busy ? <Spinner /> : <>Upload {files.length || ''}</>}
        </button>
      }
    >
      <button className="dropzone" onClick={() => input.current.click()}>
        <UploadCloud size={30} />
        <strong>Choose files</strong>
        <small className="muted">or drag them anywhere on the Documents page</small>
      </button>
      <input ref={input} type="file" multiple hidden onChange={(e) => setFiles((fs) => [...fs, ...e.target.files])} />
      {files.length > 0 && (
        <ul className="file-queue">
          {files.map((f, i) => (
            <li key={i}>
              <FileIcon name={f.name} mime={f.type} size={16} />
              <span className="grow ellipsis">{f.name}</span>
              <small className="muted">{fileSize(f.size)}</small>
              <button className="icon-btn ghost sm" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} aria-label="Remove">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="field">
        <span>Description (optional)</span>
        <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this, and why does it matter?" />
      </label>
    </Modal>
  );
}

function PreviewModal({ doc, onClose, onDownload }) {
  const [url, setUrl] = useState(null);
  const [text, setText] = useState(null);
  const [error, setError] = useState('');
  const kind = fileKind(doc.name, doc.mime);
  const isText = /^text\//.test(doc.mime) || /\.(txt|md|csv|json|log)$/i.test(doc.name);
  const previewable = ['image', 'pdf', 'video', 'audio'].includes(kind) || isText;

  useEffect(() => {
    if (!previewable) return;
    let u;
    fetchDocBlob(doc)
      .then(async (blob) => {
        if (isText) setText(await blob.text());
        else {
          u = URL.createObjectURL(new Blob([blob], { type: doc.mime }));
          setUrl(u);
        }
      })
      .catch((e) => setError(e.message));
    return () => u && URL.revokeObjectURL(u);
  }, [doc.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal
      wide
      title={doc.name}
      subtitle={`${fileSize(doc.size)} · shared by ${doc.uploader?.name || 'someone'} · ${fullDate(doc.createdAt)}`}
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={onDownload}>
          <Download size={17} /> Download
        </button>
      }
    >
      <div className="preview">
        {!previewable && (
          <Empty title="No preview for this file type">
            <FileIcon name={doc.name} mime={doc.mime} size={34} />
            <br />
            Download it to open in its own app.
          </Empty>
        )}
        {error && <div className="form-error">{error}</div>}
        {previewable && !url && text === null && !error && <Spinner />}
        {url && kind === 'image' && <img src={url} alt={doc.name} />}
        {url && kind === 'pdf' && <iframe src={url} title={doc.name} />}
        {url && kind === 'video' && <video src={url} controls />}
        {url && kind === 'audio' && <audio src={url} controls />}
        {text !== null && <pre className="mono">{text.slice(0, 200000)}</pre>}
      </div>
    </Modal>
  );
}
