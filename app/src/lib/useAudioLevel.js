import { useEffect, useState } from 'react';

let sharedCtx;
const ctx = () => (sharedCtx ||= new (window.AudioContext || window.webkitAudioContext)());

/** Returns true while the stream's audio is above a speaking threshold. */
export function useSpeaking(stream, version) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!track) return setSpeaking(false);
    const ac = ctx();
    ac.resume().catch(() => {});
    const src = ac.createMediaStreamSource(new MediaStream([track]));
    const an = ac.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let hold = 0;
    const iv = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += (v - 128) ** 2;
      const rms = Math.sqrt(sum / buf.length);
      if (rms > 6 && track.enabled) hold = 4;
      else hold = Math.max(0, hold - 1);
      setSpeaking(hold > 0);
    }, 120);
    return () => {
      clearInterval(iv);
      src.disconnect();
    };
  }, [stream, version]);
  return speaking;
}
