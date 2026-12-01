import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Search, Plus, Send, Paperclip, Smile, ArrowLeft, Users, Hash, Download, MessagesSquare, Armchair, Check, UploadCloud } from 'lucide-react';
import { api, downloadDoc } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import { useCall } from '../lib/call.jsx';
import { clock, conversationTitle, dayLabel, fileSize, timeAgo } from '../lib/format.js';
import { Avatar, Empty, FileIcon, Modal, Spinner } from '../components/ui.jsx';

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🔥', '👏', '🙏', '✅', '👀', '💡', '🚀', '😊', '🤝', '📌', '💚', '😮'];

function ConvAvatar({ conv, meId, online, size = 44 }) {
  if (conv.type === 'table')
    return (
      <span className="conv-badge table" style={{ width: size, height: size }}>
        <Armchair size={size * 0.45} />
      </span>
    );
  if (conv.type === 'group')
    return (
      <span className="conv-badge group" style={{ width: size, height: size }}>
        <Hash size={size * 0.45} />
      </span>
    );
  const other = conv.members.find((m) => m.id !== meId) || conv.members[0];
  return <Avatar user={other} size={size} online={online.has(other?.id)} />;
}

export default function Chat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, conversations, online, activeConversation, markRead } = useApp();
  const [search, setSearch] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const activeId = id ? Number(id) : null;
  const active = conversations.find((c) => c.id === activeId);

  useEffect(() => {
    activeConversation.current = activeId;
    if (activeId) markRead(activeId);
    return () => (activeConversation.current = null);
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = conversations.filter((c) => conversationTitle(c, user.id).toLowerCase().includes(search.toLowerCase()));

  return (
    <div className={`page chat-page ${activeId ? 'has-active' : ''}`}>
      <aside className="conv-list glass">
        <header className="conv-head">
          <h2>Chats</h2>
          <button className="icon-btn primary" onClick={() => setNewOpen(true)} aria-label="New chat">
            <Plus size={18} />
          </button>
        </header>
        <div className="search">
          <Search size={16} />
          <input placeholder="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <ul className="conv-items">
          {filtered.map((c) => {
            const title = conversationTitle(c, user.id);
            const lastSender = c.last && c.type !== 'direct' ? (c.last.senderId === user.id ? 'You' : c.members.find((m) => m.id === c.last.senderId)?.name.split(' ')[0]) : c.last?.senderId === user.id ? 'You' : null;
            return (
              <li key={c.id}>
                <button className={`conv-item ${c.id === activeId ? 'active' : ''}`} onClick={() => navigate(`/chat/${c.id}`)}>
                  <ConvAvatar conv={c} meId={user.id} online={online} />
                  <span className="grow">
                    <span className="row between">
                      <strong className="ellipsis">{title}</strong>
                      <small className="muted">{c.last ? timeAgo(c.last.at) : ''}</small>
                    </span>
                    <span className="row between">
                      <small className="muted ellipsis">
                        {c.last ? (
                          <>
                            {lastSender && `${lastSender}: `}
                            {c.last.hasDocument && !c.last.body ? '📎 Shared a file' : c.last.body}
                          </>
                        ) : c.type === 'table' ? (
                          'Everyone in the workspace'
                        ) : (
                          'Say hello 👋'
                        )}
                      </small>
                      {c.unread > 0 && <b className="badge">{c.unread}</b>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>

      <section className="conv-view glass">
        {active ? (
          <Conversation key={active.id} conv={active} />
        ) : (
          <Empty icon={MessagesSquare} title="Pick a conversation">
            Chat with the whole team in <b>The Table</b>, start a group, or message anyone privately.
          </Empty>
        )}
      </section>

      {newOpen && <NewChatModal onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function Conversation({ conv }) {
  const { user, socket, online, toast, config, markRead } = useApp();
  const { inCall, join } = useCall();
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState({});
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const scroller = useRef(null);
  const fileInput = useRef(null);
  const inputRef = useRef(null);
  const lastTyping = useRef(0);
  const stickToBottom = useRef(true);
  const prevHeight = useRef(null);

  const memberMap = useMemo(() => new Map(conv.members.map((m) => [m.id, m])), [conv.members]);
  const title = conversationTitle(conv, user.id);
  const other = conv.type === 'direct' ? conv.members.find((m) => m.id !== user.id) : null;

  useEffect(() => {
    setLoading(true);
    api(`/conversations/${conv.id}/messages`)
      .then((d) => {
        setMessages(d.messages);
        setHasMore(d.hasMore);
      })
      .catch((e) => toast(e.message, 'error'))
      .finally(() => setLoading(false));
    inputRef.current?.focus();
  }, [conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!socket) return;
    const onMsg = (m) => {
      if (m.conversationId !== conv.id) return;
      setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]));
      setTyping((t) => ({ ...t, [m.senderId]: 0 }));
      if (!document.hidden) markRead(conv.id);
    };
    const onTyping = ({ conversationId, userId }) => {
      if (conversationId !== conv.id) return;
      setTyping((t) => ({ ...t, [userId]: Date.now() }));
    };
    socket.on('message:new', onMsg);
    socket.on('typing', onTyping);
    const iv = setInterval(() => setTyping((t) => ({ ...t })), 1500);
    return () => {
      socket.off('message:new', onMsg);
      socket.off('typing', onTyping);
      clearInterval(iv);
    };
  }, [socket, conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop = el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, loading]);

  const onScroll = async () => {
    const el = scroller.current;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (el.scrollTop < 60 && hasMore && !loading && messages[0]) {
      setLoading(true);
      prevHeight.current = el.scrollHeight;
      const d = await api(`/conversations/${conv.id}/messages?before=${encodeURIComponent(messages[0].createdAt)}`).catch(() => null);
      if (d) {
        setMessages((ms) => [...d.messages, ...ms]);
        setHasMore(d.hasMore);
      }
      setLoading(false);
    }
  };

  const send = async (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText('');
    stickToBottom.current = true;
    try {
      const { message } = await api(`/conversations/${conv.id}/messages`, { method: 'POST', body: { body } });
      setMessages((ms) => (ms.some((x) => x.id === message.id) ? ms : [...ms, message]));
    } catch (err) {
      setText(body);
      toast(err.message, 'error');
    }
  };

  const uploadFiles = async (files) => {
    if (!files?.length) return;
    setUploading(true);
    stickToBottom.current = true;
    for (const file of files) {
      if (file.size > config.maxDocMb * 1024 * 1024) {
        toast(`${file.name} is larger than ${config.maxDocMb} MB.`, 'error');
        continue;
      }
      const form = new FormData();
      form.append('file', file);
      form.append('conversationId', conv.id);
      try {
        const { message } = await api('/documents', { method: 'POST', form });
        if (message) setMessages((ms) => (ms.some((x) => x.id === message.id) ? ms : [...ms, message]));
      } catch (err) {
        toast(err.message, 'error');
      }
    }
    setUploading(false);
  };

  const onType = (v) => {
    setText(v);
    if (Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      socket?.emit('typing', { conversationId: conv.id });
    }
  };

  const typers = Object.entries(typing)
    .filter(([uid, ts]) => Number(uid) !== user.id && Date.now() - ts < 3500)
    .map(([uid]) => memberMap.get(Number(uid))?.name.split(' ')[0])
    .filter(Boolean);

  let subtitle;
  if (conv.type === 'direct') subtitle = online.has(other?.id) ? 'Online' : other ? 'Offline' : '';
  else subtitle = `${conv.members.length} member${conv.members.length === 1 ? '' : 's'} · ${conv.members.filter((m) => online.has(m.id)).length} online`;

  return (
    <div
      className="conversation"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget) || setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        uploadFiles([...e.dataTransfer.files]);
      }}
    >
      <header className="conv-view-head">
        <button className="icon-btn ghost mobile-only" onClick={() => navigate('/chat')} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <ConvAvatar conv={conv} meId={user.id} online={online} size={42} />
        <div className="grow">
          <h3>{title}</h3>
          <small className={`muted ${conv.type === 'direct' && online.has(other?.id) ? 'online-text' : ''}`}>{subtitle}</small>
        </div>
        {conv.type !== 'direct' && <span className="member-faces desktop-only">{conv.members.slice(0, 5).map((m) => <Avatar key={m.id} user={m} size={28} online={online.has(m.id)} />)}</span>}
        <button
          className="btn ghost sm"
          onClick={() => {
            navigate('/table');
            if (!inCall) join();
          }}
          title="Join the Table (video meeting)"
        >
          <Armchair size={16} /> <span className="desktop-only">Join Table</span>
        </button>
      </header>

      <div className="messages" ref={scroller} onScroll={onScroll}>
        {loading && messages.length === 0 && (
          <div className="center pad">
            <Spinner />
          </div>
        )}
        {!loading && messages.length === 0 && (
          <Empty icon={conv.type === 'direct' ? MessagesSquare : Users} title={conv.type === 'direct' ? `Start chatting with ${title}` : `Welcome to ${title}`}>
            Messages and files shared here are visible to {conv.type === 'direct' ? 'just the two of you' : 'everyone in this chat'}.
          </Empty>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const grouped = !newDay && prev && prev.senderId === m.senderId && new Date(m.createdAt) - new Date(prev.createdAt) < 5 * 60000;
          const mine = m.senderId === user.id;
          const sender = memberMap.get(m.senderId) || { name: 'Former member', color: '#475569' };
          return (
            <div key={m.id}>
              {newDay && (
                <div className="day-sep">
                  <span>{dayLabel(m.createdAt)}</span>
                </div>
              )}
              <div className={`msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`}>
                {!mine && <span className="msg-av">{!grouped && <Avatar user={sender} size={32} />}</span>}
                <div className="msg-body">
                  {!mine && !grouped && conv.type !== 'direct' && (
                    <span className="msg-name" style={{ color: sender.color }}>
                      {sender.name}
                    </span>
                  )}
                  {m.document && (
                    <button className="attachment" onClick={() => downloadDoc(m.document).catch((e) => toast(e.message, 'error'))}>
                      <FileIcon name={m.document.name} mime={m.document.mime} size={18} />
                      <span className="grow">
                        <strong className="ellipsis">{m.document.name}</strong>
                        <small>{fileSize(m.document.size)}</small>
                      </span>
                      <Download size={16} />
                    </button>
                  )}
                  {m.body && <p className="bubble">{m.body}</p>}
                  <time>
                    {clock(m.createdAt)} {mine && <Check size={12} />}
                  </time>
                </div>
              </div>
            </div>
          );
        })}
        {typers.length > 0 && (
          <div className="typing">
            <span className="typing-dots">
              <i />
              <i />
              <i />
            </span>
            {typers.join(', ')} {typers.length === 1 ? 'is' : 'are'} typing…
          </div>
        )}
      </div>

      <form className="composer" onSubmit={send}>
        {emojiOpen && (
          <div className="emoji-pop glass">
            {EMOJIS.map((em) => (
              <button
                type="button"
                key={em}
                onClick={() => {
                  setText((t) => t + em);
                  setEmojiOpen(false);
                  inputRef.current?.focus();
                }}
              >
                {em}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="icon-btn ghost" onClick={() => fileInput.current.click()} disabled={uploading} aria-label="Attach a file">
          {uploading ? <Spinner size={16} /> : <Paperclip size={19} />}
        </button>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => uploadFiles([...e.target.files]).then(() => (e.target.value = ''))} />
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          placeholder={`Message ${title}`}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="button" className="icon-btn ghost" onClick={() => setEmojiOpen((o) => !o)} aria-label="Emoji">
          <Smile size={19} />
        </button>
        <button className="icon-btn primary send" disabled={!text.trim()} aria-label="Send">
          <Send size={18} />
        </button>
      </form>

      {dragging && (
        <div className="drop-overlay">
          <UploadCloud size={44} />
          <strong>Drop to share in {title}</strong>
        </div>
      )}
    </div>
  );
}

function NewChatModal({ onClose }) {
  const { users, user, online, refreshConversations, toast } = useApp();
  const navigate = useNavigate();
  const [mode, setMode] = useState('direct');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const list = users.filter((u) => u.id !== user.id && u.active && u.name.toLowerCase().includes(q.toLowerCase()));

  const openDirect = async (id) => {
    setBusy(true);
    try {
      const { conversation } = await api('/conversations/direct', { method: 'POST', body: { userId: id } });
      await refreshConversations();
      navigate(`/chat/${conversation.id}`);
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };

  const createGroup = async () => {
    setBusy(true);
    try {
      const { conversation } = await api('/conversations/group', { method: 'POST', body: { name, memberIds: picked } });
      await refreshConversations();
      navigate(`/chat/${conversation.id}`);
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New conversation"
      onClose={onClose}
      footer={
        mode === 'group' && (
          <button className="btn primary" disabled={busy || !name.trim() || picked.length === 0} onClick={createGroup}>
            Create group · {picked.length + 1} people
          </button>
        )
      }
    >
      <div className="segmented">
        <button className={mode === 'direct' ? 'on' : ''} onClick={() => setMode('direct')}>
          Private chat
        </button>
        <button className={mode === 'group' ? 'on' : ''} onClick={() => setMode('group')}>
          Group chat
        </button>
      </div>
      {mode === 'group' && (
        <label className="field">
          <span>Group name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Design crew" maxLength={60} />
        </label>
      )}
      <div className="search">
        <Search size={16} />
        <input placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      </div>
      <ul className="pick-list">
        {list.map((u) => {
          const on = picked.includes(u.id);
          return (
            <li key={u.id}>
              <button
                className={`pick ${on ? 'on' : ''}`}
                disabled={busy}
                onClick={() => (mode === 'direct' ? openDirect(u.id) : setPicked((p) => (on ? p.filter((x) => x !== u.id) : [...p, u.id])))}
              >
                <Avatar user={u} size={36} online={online.has(u.id)} />
                <span className="grow">
                  <strong>{u.name}</strong>
                  <small className="muted">{u.title || u.email}</small>
                </span>
                {mode === 'group' && <span className={`check ${on ? 'on' : ''}`}>{on && <Check size={14} />}</span>}
              </button>
            </li>
          );
        })}
        {list.length === 0 && <Empty title="No members found">Ask an admin to add more people.</Empty>}
      </ul>
    </Modal>
  );
}
