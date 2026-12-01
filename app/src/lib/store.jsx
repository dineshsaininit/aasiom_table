import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, getServer, getToken, isDesktop, onUnauthorized, setToken } from './api.js';
import { conversationTitle } from './format.js';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

let toastSeq = 0;

export function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [users, setUsers] = useState([]);
  const [online, setOnline] = useState(() => new Set());
  const [table, setTable] = useState({ live: false, people: [] });
  const [conversations, setConversations] = useState([]);
  const [config, setConfig] = useState({ transcription: 'device', maxDocMb: 25 });
  const [toasts, setToasts] = useState([]);
  const activeConversation = useRef(null);
  const userRef = useRef(null);
  userRef.current = user;
  const convRef = useRef([]);
  convRef.current = conversations;

  const toast = useCallback((message, kind = 'info', extra = {}) => {
    const id = ++toastSeq;
    setToasts((t) => [...t.slice(-3), { id, message, kind, ...extra }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), extra.duration || 4200);
  }, []);
  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setConversations([]);
  }, []);

  useEffect(() => onUnauthorized(logout), [logout]);

  // Restore session. If the server is unreachable we keep the saved session and retry,
  // instead of signing the user out.
  const [bootError, setBootError] = useState('');
  useEffect(() => {
    if (!getToken()) return setBooting(false);
    let timer;
    let cancelled = false;
    const attempt = () =>
      api('/me')
        .then((d) => {
          if (cancelled) return;
          setUser(d.user);
          setBooting(false);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err.status === 401) {
            setToken(null);
            setBooting(false);
          } else {
            setBootError(err.message);
            timer = setTimeout(attempt, 4000);
          }
        });
    attempt();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const d = await api('/auth/login', { method: 'POST', body: { email, password } });
    setToken(d.token);
    setUser(d.user);
  }, []);

  const refreshUsers = useCallback(() => api('/users').then((d) => setUsers(d.users)).catch(() => {}), []);
  const refreshConversations = useCallback(
    () => api('/conversations').then((d) => setConversations(d.conversations)).catch(() => {}),
    []
  );

  const notify = useCallback((title, body) => {
    if (isDesktop) {
      window.aasiomDesktop.notify(title, body);
      window.aasiomDesktop.flash();
    } else if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  }, []);

  // Live connection.
  useEffect(() => {
    if (!user) return;
    refreshUsers();
    refreshConversations();
    api('/config').then(setConfig).catch(() => {});
    if (!isDesktop && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});

    const s = io(getServer(), { auth: { token: getToken() }, transports: ['websocket', 'polling'], reconnectionDelayMax: 4000 });
    setSocket(s);
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    s.on('connect_error', (err) => {
      setConnected(false);
      if (err.message === 'unauthorized') logout();
    });
    s.on('presence:list', (ids) => setOnline(new Set(ids)));
    s.on('presence', ({ userId, online: on, lastSeen }) => {
      setOnline((prev) => {
        const next = new Set(prev);
        on ? next.add(userId) : next.delete(userId);
        return next;
      });
      if (!on) setUsers((us) => us.map((u) => (u.id === userId ? { ...u, lastSeen } : u)));
    });
    s.on('table:status', setTable);
    s.on('member:added', (u) => setUsers((us) => (us.some((x) => x.id === u.id) ? us : [...us, u])));
    s.on('member:updated', (u) => {
      setUsers((us) => us.map((x) => (x.id === u.id ? u : x)));
      if (u.id === userRef.current?.id) setUser(u);
    });
    s.on('conversation:new', refreshConversations);
    s.on('announcement:new', (a) => {
      toast(`📣 ${a.author}: ${a.body}`, 'info', { duration: 7000 });
      notify('Announcement', a.body);
    });
    s.on('message:new', (m) => {
      const me = userRef.current?.id;
      const isActive = activeConversation.current === m.conversationId && !document.hidden;
      setConversations((cs) => {
        const idx = cs.findIndex((c) => c.id === m.conversationId);
        if (idx === -1) return cs;
        const c = cs[idx];
        const updated = {
          ...c,
          last: { body: m.body, at: m.createdAt, senderId: m.senderId, hasDocument: Boolean(m.document) },
          unread: m.senderId !== me && !isActive ? c.unread + 1 : c.unread,
        };
        const rest = cs.filter((_, i) => i !== idx);
        const pinned = rest.filter((x) => x.type === 'table' && updated.type !== 'table');
        const others = rest.filter((x) => !(x.type === 'table' && updated.type !== 'table'));
        return updated.type === 'table' ? [updated, ...rest] : [...pinned, updated, ...others];
      });
      if (!convRef.current.some((c) => c.id === m.conversationId)) refreshConversations();
      if (m.senderId !== me && !isActive) {
        const c = convRef.current.find((x) => x.id === m.conversationId);
        const sender = c?.members.find((x) => x.id === m.senderId)?.name || 'New message';
        const where = c && c.type !== 'direct' ? ` · ${conversationTitle(c, me)}` : '';
        const text = m.document ? `📎 ${m.document.name}` : m.body;
        toast(`${sender}${where}: ${text}`, 'message', { conversationId: m.conversationId, duration: 5000 });
        notify(`${sender}${where}`, text);
      }
    });
    return () => {
      s.disconnect();
      setSocket(null);
      setConnected(false);
    };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = useCallback((conversationId) => {
    setConversations((cs) => cs.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)));
    api(`/conversations/${conversationId}/read`, { method: 'POST' }).catch(() => {});
  }, []);

  const unreadTotal = conversations.reduce((n, c) => n + (c.unread || 0), 0);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const value = {
    user,
    setUser,
    booting,
    bootError,
    cancelBoot: () => {
      setToken(null);
      setBooting(false);
    },
    login,
    logout,
    socket,
    connected,
    users,
    userById,
    refreshUsers,
    online,
    table,
    conversations,
    setConversations,
    refreshConversations,
    markRead,
    unreadTotal,
    activeConversation,
    config,
    toasts,
    toast,
    dismissToast,
    notify,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
