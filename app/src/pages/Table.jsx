import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mic, MicOff, Video, VideoOff, MonitorUp, MonitorX, Hand, SmilePlus, PhoneOff, MessageSquareText, Captions, CaptionsOff,
  Star, Users, Send, ArrowLeft, ScrollText, Armchair, Radio, X, Monitor, AppWindow, Settings2, SwitchCamera,
} from 'lucide-react';
import { useApp } from '../lib/store.jsx';
import { useCall, cameraConstraints } from '../lib/call.jsx';
import { isDesktop } from '../lib/api.js';
import { clock, stopwatch } from '../lib/format.js';
import { useSpeaking } from '../lib/useAudioLevel.js';
import RoundTable from '../components/RoundTable.jsx';
import { Avatar, EditableText, Empty, Modal, Spinner } from '../components/ui.jsx';

const REACTIONS = ['👍', '👏', '😂', '❤️', '🎉', '🔥', '😮', '💡'];

export default function TablePage() {
  const { inCall } = useCall();
  return inCall ? <Room /> : <Lobby />;
}

// ───────────────────────── lobby ─────────────────────────

function Lobby() {
  const { table } = useApp();
  const { join, joining, camId, refreshDevices } = useCall();
  const navigate = useNavigate();
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [previewStream, setPreviewStream] = useState(null);
  const videoRef = useRef(null);

  useEffect(() => {
    let stream;
    let cancelled = false;
    if (cam) {
      navigator.mediaDevices
        ?.getUserMedia({ video: cameraConstraints(camId) })
        .catch(() => navigator.mediaDevices.getUserMedia({ video: cameraConstraints('') }))
        .then((s) => {
          if (cancelled) return s.getTracks().forEach((t) => t.stop());
          stream = s;
          setPreviewStream(s);
          refreshDevices(); // camera names become readable once permission is granted
        })
        .catch(() => setPreviewStream(null));
    } else setPreviewStream(null);
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cam, camId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = previewStream;
  }, [previewStream]);

  const sit = () => {
    previewStream?.getTracks().forEach((t) => t.stop());
    join({ mic, cam });
  };

  return (
    <div className="page lobby">
      <button className="btn ghost sm back" onClick={() => navigate(-1)}>
        <ArrowLeft size={16} /> Back
      </button>
      <div className="lobby-grid">
        <div className="lobby-table">
          <RoundTable people={table.people} live={table.live} startedAt={table.startedAt} size={Math.min(420, window.innerWidth - 60)} />
        </div>
        <div className="lobby-card glass">
          <span className={`chip ${table.live ? 'live' : ''}`}>
            <i className="dot" /> {table.live ? 'In session' : 'Open'}
          </span>
          <h1>{table.live ? table.title : 'The Table'}</h1>
          <p className="muted">
            {table.live
              ? `${table.people.length} ${table.people.length === 1 ? 'person is' : 'people are'} seated. Everything said here is transcribed and saved to Meeting Discussions.`
              : 'Nobody is here yet. Sit down to start a meeting — others can join with one click from anywhere in the app.'}
          </p>

          <div className="preview-frame">
            {previewStream ? <video ref={videoRef} autoPlay muted playsInline className="mirror" /> : <div className="preview-off"><VideoOff size={28} /><span>Camera off</span></div>}
            <div className="preview-controls">
              <button className={`round-btn ${mic ? '' : 'off'}`} onClick={() => setMic((m) => !m)} aria-label="Microphone">
                {mic ? <Mic size={19} /> : <MicOff size={19} />}
              </button>
              <button className={`round-btn ${cam ? '' : 'off'}`} onClick={() => setCam((c) => !c)} aria-label="Camera">
                {cam ? <Video size={19} /> : <VideoOff size={19} />}
              </button>
            </div>
          </div>

          <DevicePickers />

          <button className="btn primary lg block" onClick={sit} disabled={joining}>
            {joining ? <Spinner /> : <><Armchair size={19} /> {table.live ? 'Take a seat' : 'Start the meeting'}</>}
          </button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── room ─────────────────────────

function Room() {
  const { user, toast } = useApp();
  const call = useCall();
  const { meeting, peers, local, preview, micStream, reactions, transcription, interim, entries } = call;
  const [panel, setPanel] = useState(window.innerWidth > 1100 ? 'chat' : null);
  const [captions, setCaptions] = useState(true);
  const [reactOpen, setReactOpen] = useState(false);
  const [picker, setPicker] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [, tick] = useState(0);
  const lastSeenChat = useRef(entries.filter((e) => e.kind === 'chat').length);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const chatCount = entries.filter((e) => e.kind === 'chat').length;
  if (panel === 'chat') lastSeenChat.current = chatCount;
  const unreadChat = chatCount - lastSeenChat.current;

  // Keyboard shortcuts (desktop).
  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key === 'm') call.toggleMic();
      if (e.key === 'v') call.toggleCam();
      if (e.key === 'h') call.toggleHand();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [call]);

  const tiles = useMemo(() => {
    const me = { id: 'me', user, state: local, stream: preview, audio: micStream, v: 0, self: true };
    return [me, ...Object.entries(peers).map(([id, p]) => ({ id, ...p, audio: p.stream }))];
  }, [peers, local, preview, micStream, user]);

  const sharer = tiles.find((t) => t.state.screen);
  const elapsed = (Date.now() - new Date(meeting.startedAt).getTime()) / 1000;
  const recentSpeech = entries.filter((e) => e.kind === 'speech' && Date.now() - new Date(e.createdAt).getTime() < 9000).slice(-2);

  const share = () => {
    if (local.screen) return call.stopShare();
    if (isDesktop) setPicker(true);
    else call.startShare();
  };

  const transcriptLabel = {
    live: 'Transcribing',
    off: 'Transcript off',
    unavailable: 'Chat & highlights recorded',
    error: 'Transcription error',
  }[transcription];

  return (
    <div className={`room ${panel ? 'with-panel' : ''}`}>
      <header className="room-head">
        <div className="room-title">
          <span className="rt-live">
            <i />
          </span>
          <EditableText value={meeting.title} onSave={call.rename} className="room-name" />
          <span className="mono muted">{stopwatch(elapsed)}</span>
        </div>
        <div className="room-badges">
          <span className={`chip sm ${transcription === 'live' ? 'live' : ''}`} title="Everything in this meeting is saved to Meeting Discussions">
            <Radio size={13} /> {transcriptLabel}
          </span>
          <span className="chip sm">
            <Users size={13} /> {tiles.length}
          </span>
        </div>
      </header>

      <div className="room-body">
        <div className={`stage ${sharer ? 'sharing' : ''}`}>
          {sharer && (
            <div className="stage-main">
              <Tile tile={sharer} big />
            </div>
          )}
          <div className={`tiles n${Math.min(tiles.length, 9)} ${sharer ? 'strip' : ''}`}>
            {tiles
              .filter((t) => t !== sharer)
              .map((t) => (
                <Tile key={t.id} tile={t} />
              ))}
          </div>

          {captions && (recentSpeech.length > 0 || interim) && (
            <div className="captions">
              {recentSpeech.map((e) => (
                <p key={e.id}>
                  <b style={{ color: e.user?.color }}>{e.user?.name.split(' ')[0]}:</b> {e.body}
                </p>
              ))}
              {interim && (
                <p className="interim">
                  <b>You:</b> {interim}
                </p>
              )}
            </div>
          )}

          <div className="reaction-layer">
            {reactions.map((r) => (
              <span key={r.id} className="floating-reaction" style={{ left: `${r.x}%` }}>
                {r.emoji}
                <small>{r.name.split(' ')[0]}</small>
              </span>
            ))}
          </div>
        </div>

        {panel && <SidePanel tab={panel} setTab={setPanel} tiles={tiles} onClose={() => setPanel(null)} />}
      </div>

      <footer className="dock glass">
        <div className="dock-group">
          <DockBtn on={local.mic} onClick={call.toggleMic} icon={local.mic ? Mic : MicOff} label={local.mic ? 'Mute' : 'Unmute'} danger={!local.mic} />
          <DockBtn on={local.cam} onClick={call.toggleCam} icon={local.cam ? Video : VideoOff} label={local.cam ? 'Stop video' : 'Start video'} danger={!local.cam} />
          {local.cam && call.devices.cams.length > 1 && <DockBtn onClick={call.flipCamera} icon={SwitchCamera} label="Flip" className="mobile-only" />}
          <DockBtn onClick={() => setDevicesOpen(true)} icon={Settings2} label="Devices" className="desktop-only" />
          {call.canShareScreen && <DockBtn on={local.screen} active={local.screen} onClick={share} icon={local.screen ? MonitorX : MonitorUp} label={local.screen ? 'Stop share' : 'Share screen'} />}
        </div>
        <div className="dock-group">
          <DockBtn active={local.hand} onClick={call.toggleHand} icon={Hand} label={local.hand ? 'Lower hand' : 'Raise hand'} />
          <div className="react-wrap">
            <DockBtn onClick={() => setReactOpen((o) => !o)} icon={SmilePlus} label="React" active={reactOpen} />
            {reactOpen && (
              <div className="react-pop glass">
                {REACTIONS.map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      call.react(r);
                      setReactOpen(false);
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
          </div>
          <DockBtn onClick={() => setHighlightOpen(true)} icon={Star} label="Highlight" />
          <DockBtn active={captions} onClick={() => setCaptions((c) => !c)} icon={captions ? Captions : CaptionsOff} label="Captions" className="desktop-only" />
        </div>
        <div className="dock-group">
          <DockBtn active={panel === 'chat'} onClick={() => setPanel((p) => (p === 'chat' ? null : 'chat'))} icon={MessageSquareText} label="Chat" badge={panel !== 'chat' && unreadChat > 0 ? unreadChat : null} />
          <DockBtn active={panel === 'transcript'} onClick={() => setPanel((p) => (p === 'transcript' ? null : 'transcript'))} icon={ScrollText} label="Transcript" />
          <button
            className="leave-btn"
            onClick={() => {
              call.hangUp();
              toast('You left the table. The meeting is saved in Meeting Discussions.');
            }}
          >
            <PhoneOff size={19} /> <span>Leave</span>
          </button>
        </div>
      </footer>

      {devicesOpen && (
        <Modal title="Camera & microphone" subtitle="Changes apply instantly — nobody gets disconnected." onClose={() => setDevicesOpen(false)}>
          <DevicePickers />
        </Modal>
      )}
      {highlightOpen && (
        <HighlightModal
          onClose={() => setHighlightOpen(false)}
          onSave={(note) => {
            setHighlightOpen(false);
            call.highlight(note);
          }}
        />
      )}
      {picker && (
        <ScreenPicker
          onClose={() => setPicker(false)}
          onPick={(id) => {
            setPicker(false);
            call.startShare(id);
          }}
        />
      )}
    </div>
  );
}

function DockBtn({ icon: Icon, label, onClick, on = true, active, danger, badge, className = '' }) {
  return (
    <button className={`dock-btn ${active ? 'active' : ''} ${danger ? 'off' : ''} ${className}`} onClick={onClick} title={label} aria-pressed={active ?? on}>
      <Icon size={20} />
      <span>{label}</span>
      {badge ? <b className="badge">{badge}</b> : null}
    </button>
  );
}

function Tile({ tile, big }) {
  const videoRef = useRef(null);
  const speaking = useSpeaking(tile.audio, tile.v);
  const showVideo = tile.stream && (tile.state.cam || tile.state.screen) && tile.stream.getVideoTracks().length > 0;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== tile.stream) el.srcObject = tile.stream || null;
    el.play().catch(() => {});
  }, [tile.stream, tile.v, showVideo]);

  const firstName = tile.self ? 'You' : tile.user.name;
  return (
    <div className={`tile ${speaking && tile.state.mic ? 'speaking' : ''} ${big ? 'big' : ''} ${tile.state.screen ? 'screen' : ''}`}>
      <video ref={videoRef} autoPlay playsInline muted className={`${tile.self && !tile.state.screen ? 'mirror' : ''} ${showVideo ? '' : 'hidden'}`} />
      {!showVideo && (
        <div className="tile-avatar">
          <Avatar user={tile.user} size={big ? 120 : 76} speaking={speaking && tile.state.mic} />
        </div>
      )}
      <div className="tile-foot">
        <span className="tile-name">
          {tile.state.mic ? <Mic size={13} className={speaking ? 'speak-ic' : ''} /> : <MicOff size={13} className="off-ic" />}
          {firstName}
          {tile.state.screen && <em> · presenting</em>}
        </span>
        {tile.conn && ['connecting', 'new', 'failed', 'disconnected'].includes(tile.conn) && !tile.self && <span className="tile-conn">{tile.conn === 'failed' ? 'Connection failed' : 'Connecting…'}</span>}
      </div>
      {tile.state.hand && <span className="tile-hand">✋</span>}
    </div>
  );
}

function SidePanel({ tab, setTab, tiles, onClose }) {
  const { entries, sendChat } = useCall();
  const { user } = useApp();
  const [text, setText] = useState('');
  const listRef = useRef(null);
  const shown = tab === 'chat' ? entries.filter((e) => e.kind === 'chat') : entries;

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [shown.length, tab]);

  return (
    <aside className="side-panel glass">
      <header>
        <div className="segmented sm">
          <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>
            Chat
          </button>
          <button className={tab === 'transcript' ? 'on' : ''} onClick={() => setTab('transcript')}>
            Transcript
          </button>
          <button className={tab === 'people' ? 'on' : ''} onClick={() => setTab('people')}>
            People
          </button>
        </div>
        <button className="icon-btn ghost sm" onClick={onClose} aria-label="Close panel">
          <X size={16} />
        </button>
      </header>

      {tab === 'people' ? (
        <ul className="people-list">
          {tiles.map((t) => (
            <li key={t.id}>
              <Avatar user={t.user} size={34} />
              <span className="grow">
                <strong>
                  {t.user.name}
                  {t.self && ' (you)'}
                </strong>
                <small className="muted">{t.state.screen ? 'Presenting' : t.user.title || 'Member'}</small>
              </span>
              {t.state.hand && <span>✋</span>}
              {t.state.mic ? <Mic size={15} /> : <MicOff size={15} className="off-ic" />}
              {t.state.cam ? <Video size={15} /> : <VideoOff size={15} className="off-ic" />}
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel-feed" ref={listRef}>
          {shown.length === 0 && (
            <Empty title={tab === 'chat' ? 'No messages yet' : 'Nothing recorded yet'}>
              {tab === 'chat' ? 'Messages sent here are saved with the meeting.' : 'Speech, highlights and join/leave events appear here as they happen.'}
            </Empty>
          )}
          {shown.map((e) =>
            e.kind === 'event' ? (
              <div key={e.id} className="feed-event">
                {e.body} · {clock(e.createdAt)}
              </div>
            ) : (
              <div key={e.id} className={`feed-item k-${e.kind} ${e.user?.id === user.id ? 'mine' : ''}`}>
                <Avatar user={e.user} size={26} />
                <div>
                  <span className="feed-meta">
                    <b>{e.user?.name}</b> {e.kind === 'highlight' && <em>★ highlight</em>} {e.kind === 'chat' && tab === 'transcript' && <em>chat</em>} <time>{clock(e.createdAt)}</time>
                  </span>
                  <p>{e.body}</p>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {tab === 'chat' && (
        <form
          className="panel-compose"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            sendChat(text);
            setText('');
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message everyone at the table" maxLength={2000} />
          <button className="icon-btn primary" disabled={!text.trim()} aria-label="Send">
            <Send size={16} />
          </button>
        </form>
      )}
    </aside>
  );
}

function DevicePickers() {
  const { devices, camId, micId, switchCamera, switchMic, preview } = useCall();
  // Show the camera actually in use (it can differ from the saved choice if that device was unplugged).
  const activeCam = preview?.getVideoTracks()[0]?.getSettings().deviceId;
  const camValue = devices.cams.some((c) => c.deviceId === camId) ? camId : activeCam || devices.cams[0]?.deviceId || '';
  const micValue = devices.mics.some((m) => m.deviceId === micId) ? micId : devices.mics[0]?.deviceId || '';
  return (
    <div className="device-pickers">
      <label className="field">
        <span>
          <Video size={13} /> Camera
        </span>
        <select value={camValue} onChange={(e) => switchCamera(e.target.value)} disabled={!devices.cams.length}>
          {!devices.cams.length && <option value="">No camera found</option>}
          {devices.cams.map((c, i) => (
            <option key={c.deviceId} value={c.deviceId}>
              {c.label || `Camera ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>
          <Mic size={13} /> Microphone
        </span>
        <select value={micValue} onChange={(e) => switchMic(e.target.value)} disabled={!devices.mics.length}>
          {!devices.mics.length && <option value="">No microphone found</option>}
          {devices.mics.map((m, i) => (
            <option key={m.deviceId} value={m.deviceId}>
              {m.label || `Microphone ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function HighlightModal({ onClose, onSave }) {
  const [note, setNote] = useState('');
  return (
    <Modal
      title="Highlight this moment"
      subtitle="It's pinned in the meeting record so anyone can find it later."
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={() => onSave(note)}>
          <Star size={16} /> Save highlight
        </button>
      }
    >
      <label className="field">
        <span>Note (optional)</span>
        <input autoFocus value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSave(note)} placeholder="e.g. Decision: launch moves to March" />
      </label>
    </Modal>
  );
}

function ScreenPicker({ onClose, onPick }) {
  const [sources, setSources] = useState(null);
  useEffect(() => {
    window.aasiomDesktop.listScreens().then(setSources);
  }, []);
  return (
    <Modal wide title="Share your screen" subtitle="Pick a whole screen or a single window." onClose={onClose}>
      {!sources ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : (
        <div className="screen-grid">
          {sources.map((s) => (
            <button key={s.id} className="screen-opt" onClick={() => onPick(s.id)}>
              <img src={s.thumbnail} alt="" />
              <span>
                {s.kind === 'screen' ? <Monitor size={14} /> : <AppWindow size={14} />}
                <span className="ellipsis">{s.name}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
