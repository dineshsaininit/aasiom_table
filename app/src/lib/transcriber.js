import { api } from './api.js';

const CHUNK_MS = 12000;

function pickMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

/**
 * Server mode: records the speaker's own mic in short chunks and sends the ones that contain voice
 * to the server, which transcribes them with Whisper. Because every person sends only their own
 * microphone, every line of the transcript is attributed to the right speaker.
 */
function startServerTranscriber({ getMicTrack, meetingId, onStatus }) {
  const mime = pickMime();
  if (mime === null) {
    onStatus('unavailable');
    return () => {};
  }
  let stopped = false;
  let timer;
  let recorder;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume().catch(() => {});
  onStatus('live');

  const cycle = () => {
    if (stopped) return;
    const track = getMicTrack();
    if (!track || track.readyState !== 'live' || !track.enabled) {
      timer = setTimeout(cycle, 1500);
      return;
    }
    const stream = new MediaStream([track]);
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let voiced = 0;
    const vad = setInterval(() => {
      if (!track.enabled) return;
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      if (peak > 12) voiced++;
    }, 100);

    const chunks = [];
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch {
      clearInterval(vad);
      onStatus('unavailable');
      return;
    }
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      clearInterval(vad);
      source.disconnect();
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      // ≥ 0.5 s of voice in this chunk → worth transcribing.
      if (!stopped && voiced >= 5 && blob.size > 2000) {
        const form = new FormData();
        form.append('audio', blob, 'chunk.webm');
        api(`/meetings/${meetingId}/audio`, { method: 'POST', form }).catch(() => onStatus('error'));
      }
      cycle();
    };
    recorder.start();
    timer = setTimeout(() => recorder.state !== 'inactive' && recorder.stop(), CHUNK_MS);
  };
  cycle();

  return () => {
    stopped = true;
    clearTimeout(timer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    ctx.close().catch(() => {});
  };
}

/** Device mode: the platform's own speech recognition (works where the OS/browser provides it). */
function startDeviceTranscriber({ getMicTrack, meetingId, onStatus, onInterim }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    onStatus('unavailable');
    return () => {};
  }
  let stopped = false;
  let rec;
  let failures = 0;

  const start = () => {
    if (stopped) return;
    rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = (e) => {
      failures = 0;
      onStatus('live');
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          const mic = getMicTrack();
          if (text && mic?.enabled) api(`/meetings/${meetingId}/transcript`, { method: 'POST', body: { text } }).catch(() => {});
        } else interim += r[0].transcript;
      }
      onInterim?.(interim.trim());
    };
    rec.onerror = (e) => {
      if (['network', 'not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) {
        failures = 99;
        onStatus('unavailable');
      }
    };
    rec.onend = () => {
      onInterim?.('');
      if (!stopped && failures++ < 5) setTimeout(start, 400);
    };
    try {
      rec.start();
    } catch {
      onStatus('unavailable');
    }
  };
  start();
  return () => {
    stopped = true;
    try {
      rec?.stop();
    } catch {
      /* already stopped */
    }
  };
}

export function startTranscriber(opts) {
  return opts.mode === 'server' ? startServerTranscriber(opts) : startDeviceTranscriber(opts);
}
