import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useApp } from './store.jsx';
import { isDesktop } from './api.js';
import { startTranscriber } from './transcriber.js';

const CallCtx = createContext(null);
export const useCall = () => useContext(CallCtx);

const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
if (import.meta.env.VITE_TURN_URL) {
  ICE_SERVERS.push({
    urls: import.meta.env.VITE_TURN_URL.split(','),
    username: import.meta.env.VITE_TURN_USERNAME,
    credential: import.meta.env.VITE_TURN_CREDENTIAL,
  });
}

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 }, facingMode: 'user' };
const CAM_KEY = 'aasiom.camId';
const MIC_KEY = 'aasiom.micId';
// Virtual cameras (phone-as-webcam apps, OBS…) are only used when the person picks them.
const VIRTUAL_CAM = /droidcam|virtual|obs|snap camera|manycam|xsplit|iriun|epoccam|camo/i;

export const cameraConstraints = (id) =>
  id ? { width: VIDEO.width, height: VIDEO.height, frameRate: VIDEO.frameRate, deviceId: { exact: id } } : VIDEO;
export const micConstraints = (id) => (id ? { ...AUDIO, deviceId: { exact: id } } : AUDIO);

/** getUserMedia for one device, falling back to the system default if that device is gone. */
async function openDevice(kind, id) {
  const make = (devId) => (kind === 'video' ? { video: cameraConstraints(devId) } : { audio: micConstraints(devId) });
  try {
    return await navigator.mediaDevices.getUserMedia(make(id));
  } catch (err) {
    if (!id) throw err;
    return navigator.mediaDevices.getUserMedia(make(''));
  }
}

let reactionSeq = 0;

export function CallProvider({ children }) {
  const { socket, config, toast, user } = useApp();
  const [inCall, setInCall] = useState(false);
  const [joining, setJoining] = useState(false);
  const [meeting, setMeeting] = useState(null); // { id, title, startedAt }
  const [peers, setPeers] = useState({}); // socketId -> { user, state, stream, v, conn }
  const [local, setLocal] = useState({ mic: false, cam: false, screen: false, hand: false });
  const [preview, setPreview] = useState(null); // MediaStream shown in my own tile
  const [micStream, setMicStream] = useState(null);
  const [entries, setEntries] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [transcription, setTranscription] = useState('off');
  const [interim, setInterim] = useState('');

  const pcs = useRef(new Map());
  const chains = useRef(new Map());
  const pendingIce = useRef(new Map());
  const initiated = useRef(new Set());
  const tracks = useRef({ mic: null, cam: null, screen: null });
  const stopTranscriber = useRef(null);
  const stateRef = useRef(local);
  stateRef.current = local;
  const inCallRef = useRef(false);
  const meetingIdRef = useRef(null);

  // ── device selection ──
  const [devices, setDevices] = useState({ cams: [], mics: [] });
  const [camId, setCamId] = useState(() => localStorage.getItem(CAM_KEY) || '');
  const [micId, setMicId] = useState(() => localStorage.getItem(MIC_KEY) || '');
  const camIdRef = useRef(camId);
  const micIdRef = useRef(micId);
  camIdRef.current = camId;
  micIdRef.current = micId;

  const refreshDevices = useCallback(async () => {
    const list = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) || [];
    const cams = list.filter((d) => d.kind === 'videoinput' && d.deviceId);
    const mics = list.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications');
    setDevices({ cams, mics });
    // No camera chosen yet → prefer a real webcam over virtual ones (labels are known once permission is granted).
    if (!localStorage.getItem(CAM_KEY) && cams.some((c) => c.label)) {
      const real = cams.find((c) => !VIRTUAL_CAM.test(c.label));
      if (real && real.deviceId !== camIdRef.current) {
        camIdRef.current = real.deviceId;
        setCamId(real.deviceId);
      }
    }
    return { cams, mics };
  }, []);

  useEffect(() => {
    refreshDevices();
    const md = navigator.mediaDevices;
    md?.addEventListener?.('devicechange', refreshDevices);
    return () => md?.removeEventListener?.('devicechange', refreshDevices);
  }, [refreshDevices]);

  const audioTrack = () => tracks.current.mic;
  const videoTrack = () => tracks.current.screen || tracks.current.cam;

  const refreshPreview = useCallback(() => {
    const v = videoTrack();
    setPreview(v ? new MediaStream([v]) : null);
    setMicStream(tracks.current.mic ? new MediaStream([tracks.current.mic]) : null);
  }, []);

  const patchPeer = (id, patch) =>
    setPeers((ps) => (ps[id] ? { ...ps, [id]: { ...ps[id], ...(typeof patch === 'function' ? patch(ps[id]) : patch) } } : ps));

  const sendState = (patch) => {
    setLocal((s) => ({ ...s, ...patch }));
    socket?.emit('table:state', patch);
  };

  const replaceAll = async (kind, track) => {
    for (const pc of pcs.current.values()) {
      for (const t of pc.getTransceivers()) {
        if (t.receiver.track?.kind === kind && !t.stopped) await t.sender.replaceTrack(track).catch(() => {});
      }
    }
  };

  const signal = (to, data) => socket.emit('rtc:signal', { to, data });

  const createPC = (peerId) => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcs.current.set(peerId, pc);
    pc.onicecandidate = (e) => e.candidate && signal(peerId, { candidate: e.candidate });
    pc.ontrack = (e) => {
      setPeers((ps) => {
        const p = ps[peerId];
        if (!p) return ps;
        const stream = p.stream || new MediaStream();
        for (const old of stream.getTracks().filter((t) => t.kind === e.track.kind)) stream.removeTrack(old);
        stream.addTrack(e.track);
        return { ...ps, [peerId]: { ...p, stream, v: (p.v || 0) + 1 } };
      });
    };
    pc.onconnectionstatechange = async () => {
      patchPeer(peerId, { conn: pc.connectionState });
      if (pc.connectionState === 'failed' && initiated.current.has(peerId)) {
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        signal(peerId, { description: pc.localDescription });
      }
    };
    return pc;
  };

  const flushIce = async (peerId, pc) => {
    for (const c of pendingIce.current.get(peerId) || []) await pc.addIceCandidate(c).catch(() => {});
    pendingIce.current.delete(peerId);
  };

  const callPeer = async (peerId) => {
    const pc = createPC(peerId);
    initiated.current.add(peerId);
    const a = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const v = pc.addTransceiver('video', { direction: 'sendrecv' });
    await a.sender.replaceTrack(audioTrack());
    await v.sender.replaceTrack(videoTrack());
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    signal(peerId, { description: pc.localDescription });
  };

  const handleSignal = async ({ from, data }) => {
    let pc = pcs.current.get(from);
    if (data.description) {
      if (data.description.type === 'offer') {
        if (!pc) pc = createPC(from);
        await pc.setRemoteDescription(data.description);
        for (const t of pc.getTransceivers()) {
          const kind = t.receiver.track?.kind;
          if (!kind) continue;
          t.direction = 'sendrecv';
          await t.sender.replaceTrack(kind === 'audio' ? audioTrack() : videoTrack());
        }
        await pc.setLocalDescription(await pc.createAnswer());
        signal(from, { description: pc.localDescription });
        await flushIce(from, pc);
      } else if (pc) {
        await pc.setRemoteDescription(data.description);
        await flushIce(from, pc);
      }
    } else if (data.candidate) {
      if (pc?.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else pendingIce.current.set(from, [...(pendingIce.current.get(from) || []), data.candidate]);
    }
  };

  const closePeer = (id) => {
    pcs.current.get(id)?.close();
    pcs.current.delete(id);
    chains.current.delete(id);
    pendingIce.current.delete(id);
    initiated.current.delete(id);
    setPeers((ps) => {
      const { [id]: _gone, ...rest } = ps;
      return rest;
    });
  };

  // Socket events for the table.
  useEffect(() => {
    if (!socket) return;
    const onSignal = (msg) => {
      if (!inCallRef.current) return;
      const prev = chains.current.get(msg.from) || Promise.resolve();
      const next = prev.then(() => handleSignal(msg)).catch((e) => console.warn('[rtc]', e));
      chains.current.set(msg.from, next);
    };
    const onJoined = ({ socketId, user: u, state }) => {
      if (!inCallRef.current) return;
      setPeers((ps) => ({ ...ps, [socketId]: { user: u, state, stream: null, v: 0, conn: 'new' } }));
    };
    const onLeft = ({ socketId }) => inCallRef.current && closePeer(socketId);
    const onPeerState = ({ socketId, state }) => {
      if (!inCallRef.current) return;
      setPeers((ps) => {
        const before = ps[socketId];
        if (before && state.hand && !before.state.hand) toast(`✋ ${before.user.name} raised their hand`);
        return before ? { ...ps, [socketId]: { ...before, state } } : ps;
      });
    };
    const onEntry = (e) =>
      inCallRef.current && e.meetingId === meetingIdRef.current && setEntries((es) => (es.some((x) => x.id === e.id) ? es : [...es, e]));
    const onReact = ({ user: u, emoji }) => {
      if (!inCallRef.current) return;
      const id = ++reactionSeq;
      setReactions((r) => [...r, { id, emoji, name: u.name, x: 10 + Math.random() * 80 }]);
      setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 3600);
    };
    const onRenamed = ({ meetingId, title }) => setMeeting((m) => (m && m.id === meetingId ? { ...m, title } : m));
    const onReconnect = () => {
      if (inCallRef.current) {
        toast('Connection dropped — you left the table. Tap Join to sit back down.', 'error');
        hangUp(false);
      }
    };
    socket.on('rtc:signal', onSignal);
    socket.on('table:peer-joined', onJoined);
    socket.on('table:peer-left', onLeft);
    socket.on('table:peer-state', onPeerState);
    socket.on('table:entry', onEntry);
    socket.on('table:react', onReact);
    socket.on('table:renamed', onRenamed);
    socket.io.on('reconnect', onReconnect);
    return () => {
      socket.off('rtc:signal', onSignal);
      socket.off('table:peer-joined', onJoined);
      socket.off('table:peer-left', onLeft);
      socket.off('table:peer-state', onPeerState);
      socket.off('table:entry', onEntry);
      socket.off('table:react', onReact);
      socket.off('table:renamed', onRenamed);
      socket.io.off('reconnect', onReconnect);
    };
  }, [socket]); // eslint-disable-line react-hooks/exhaustive-deps

  const runTranscriber = (meetingId) => {
    stopTranscriber.current?.();
    stopTranscriber.current = startTranscriber({
      mode: config.transcription,
      meetingId,
      getMicTrack: () => tracks.current.mic,
      onStatus: setTranscription,
      onInterim: setInterim,
    });
  };

  const join = useCallback(
    async ({ mic = true, cam = true } = {}) => {
      if (inCallRef.current || joining || !socket) return;
      setJoining(true);
      try {
        await refreshDevices();
        let micStreamNew = null;
        let camStreamNew = null;
        try {
          micStreamNew = await openDevice('audio', micIdRef.current);
        } catch {
          toast("Microphone isn't available — you can still listen, chat and watch.", 'error');
        }
        if (cam) {
          try {
            camStreamNew = await openDevice('video', camIdRef.current);
          } catch {
            toast("Camera isn't available — joining with audio only.");
          }
        }
        tracks.current.mic = micStreamNew?.getAudioTracks()[0] || null;
        tracks.current.cam = camStreamNew?.getVideoTracks()[0] || null;
        refreshDevices();
        if (tracks.current.mic) tracks.current.mic.enabled = mic;
        const startState = { mic: Boolean(tracks.current.mic) && mic, cam: Boolean(tracks.current.cam), screen: false, hand: false };

        const res = await new Promise((resolve) => socket.timeout(15000).emit('table:join', startState, (err, r) => resolve(err ? { ok: false, error: 'The server did not respond.' } : r)));
        if (!res.ok) throw new Error(res.error);

        inCallRef.current = true;
        meetingIdRef.current = res.meetingId;
        setInCall(true);
        setLocal(startState);
        setMeeting({ id: res.meetingId, title: res.title, startedAt: res.startedAt });
        setEntries(res.entries || []);
        setPeers(Object.fromEntries(res.peers.map((p) => [p.socketId, { user: p.user, state: p.state, stream: null, v: 0, conn: 'new' }])));
        refreshPreview();
        for (const p of res.peers) await callPeer(p.socketId).catch((e) => console.warn('[rtc] call failed', e));
        runTranscriber(res.meetingId);
      } catch (err) {
        for (const t of Object.values(tracks.current)) t?.stop();
        tracks.current = { mic: null, cam: null, screen: null };
        toast(err.message || 'Could not join the table.', 'error');
      } finally {
        setJoining(false);
      }
    },
    [socket, joining, config.transcription] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const hangUp = useCallback(
    (notify = true) => {
      if (!inCallRef.current) return;
      inCallRef.current = false;
      if (notify) socket?.emit('table:leave');
      stopTranscriber.current?.();
      stopTranscriber.current = null;
      for (const pc of pcs.current.values()) pc.close();
      pcs.current.clear();
      chains.current.clear();
      pendingIce.current.clear();
      initiated.current.clear();
      for (const t of Object.values(tracks.current)) t?.stop();
      tracks.current = { mic: null, cam: null, screen: null };
      setInCall(false);
      setPeers({});
      setPreview(null);
      setMicStream(null);
      setLocal({ mic: false, cam: false, screen: false, hand: false });
      setMeeting(null);
      setEntries([]);
      setReactions([]);
      setTranscription('off');
      setInterim('');
    },
    [socket]
  );

  // Leave cleanly if the app window is closed mid-meeting.
  useEffect(() => {
    const bye = () => inCallRef.current && socket?.emit('table:leave');
    window.addEventListener('beforeunload', bye);
    return () => window.removeEventListener('beforeunload', bye);
  }, [socket]);

  // Logging out ends the call.
  useEffect(() => {
    if (!user && inCallRef.current) hangUp(false);
  }, [user, hangUp]);

  const toggleMic = async () => {
    let mic = tracks.current.mic;
    if (!mic) {
      try {
        const s = await openDevice('audio', micIdRef.current);
        mic = tracks.current.mic = s.getAudioTracks()[0];
        await replaceAll('audio', mic);
        refreshPreview();
        sendState({ mic: true });
      } catch {
        toast('Microphone permission was denied.', 'error');
      }
      return;
    }
    mic.enabled = !mic.enabled;
    sendState({ mic: mic.enabled });
  };

  const toggleCam = async () => {
    if (tracks.current.cam) {
      tracks.current.cam.stop();
      tracks.current.cam = null;
      if (!tracks.current.screen) await replaceAll('video', null);
      refreshPreview();
      sendState({ cam: false });
      return;
    }
    try {
      const s = await openDevice('video', camIdRef.current);
      tracks.current.cam = s.getVideoTracks()[0];
      if (!tracks.current.screen) await replaceAll('video', tracks.current.cam);
      refreshPreview();
      sendState({ cam: true });
    } catch {
      toast('Camera permission was denied or the camera is busy.', 'error');
    }
  };

  /** Pick a camera. Mid-meeting the new camera replaces the old one for everyone, no reconnect needed. */
  const switchCamera = async (id) => {
    setCamId(id);
    camIdRef.current = id;
    localStorage.setItem(CAM_KEY, id);
    const old = tracks.current.cam;
    if (!inCallRef.current || !old) return;
    // Stop the old one first: many phones can't open front and back cameras at the same time.
    old.stop();
    try {
      const s = await openDevice('video', id);
      tracks.current.cam = s.getVideoTracks()[0];
    } catch {
      toast("Couldn't open that camera — it may be in use by another app.", 'error');
      tracks.current.cam = null;
      sendState({ cam: false });
    }
    if (!tracks.current.screen) await replaceAll('video', tracks.current.cam);
    refreshPreview();
  };

  /** Cycle to the next camera (front ↔ back on phones). */
  const flipCamera = () => {
    const cams = devices.cams;
    if (cams.length < 2) return;
    const i = cams.findIndex((c) => c.deviceId === (tracks.current.cam?.getSettings().deviceId || camIdRef.current));
    switchCamera(cams[(i + 1) % cams.length].deviceId);
  };

  const switchMic = async (id) => {
    setMicId(id);
    micIdRef.current = id;
    localStorage.setItem(MIC_KEY, id);
    const old = tracks.current.mic;
    if (!inCallRef.current || !old) return;
    try {
      const s = await openDevice('audio', id);
      const next = s.getAudioTracks()[0];
      next.enabled = old.enabled;
      old.stop();
      tracks.current.mic = next; // the transcriber reads tracks.current.mic, so it follows automatically
      await replaceAll('audio', next);
      refreshPreview();
    } catch {
      toast("Couldn't open that microphone.", 'error');
    }
  };

  const canShareScreen = Boolean(navigator.mediaDevices?.getDisplayMedia);

  const stopShare = async () => {
    const t = tracks.current.screen;
    if (!t) return;
    t.onended = null;
    t.stop();
    tracks.current.screen = null;
    await replaceAll('video', tracks.current.cam);
    refreshPreview();
    sendState({ screen: false });
  };

  const startShare = async (sourceId) => {
    if (!canShareScreen) return toast('Screen sharing is available in the desktop app.', 'error');
    try {
      if (isDesktop && sourceId) await window.aasiomDesktop.chooseScreen(sourceId);
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      const t = s.getVideoTracks()[0];
      t.contentHint = 'detail';
      t.onended = () => stopShare();
      tracks.current.screen = t;
      await replaceAll('video', t);
      refreshPreview();
      sendState({ screen: true });
    } catch (e) {
      if (e?.name !== 'NotAllowedError') toast('Could not start screen sharing.', 'error');
    }
  };

  const toggleHand = () => sendState({ hand: !stateRef.current.hand });
  const react = (emoji) => socket?.emit('table:react', emoji);
  const sendChat = (text) => socket?.emit('table:chat', text);
  const highlight = (text) => {
    socket?.emit('table:highlight', text);
    toast('⭐ Moment saved to the meeting record');
  };
  const rename = (title) => socket?.emit('table:rename', title);

  const value = {
    inCall,
    joining,
    meeting,
    peers,
    local,
    preview,
    micStream,
    entries,
    reactions,
    transcription,
    interim,
    canShareScreen,
    devices,
    camId,
    micId,
    refreshDevices,
    switchCamera,
    switchMic,
    flipCamera,
    join,
    hangUp,
    toggleMic,
    toggleCam,
    startShare,
    stopShare,
    toggleHand,
    react,
    sendChat,
    highlight,
    rename,
  };

  return (
    <CallCtx.Provider value={value}>
      {children}
      {/* Remote audio lives here so it keeps playing while you browse other pages during a meeting. */}
      <div style={{ display: 'none' }}>
        {Object.entries(peers).map(([id, p]) => (
          <RemoteAudio key={id} stream={p.stream} v={p.v} />
        ))}
      </div>
    </CallCtx.Provider>
  );
}

function RemoteAudio({ stream, v }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || !stream) return;
    const audioOnly = new MediaStream(stream.getAudioTracks());
    ref.current.srcObject = audioOnly;
    ref.current.play().catch(() => {});
  }, [stream, v]);
  return <audio ref={ref} autoPlay playsInline />;
}
