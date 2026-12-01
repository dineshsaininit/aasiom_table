import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { initDb } from './db.js';
import { router } from './routes.js';
import { setupSockets, table } from './sockets.js';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Copy server/.env.example to server/.env and fill it in.');
  process.exit(1);
}

// A failed DB call inside a socket handler must never take the whole server down.
process.on('unhandledRejection', (err) => console.error('[unhandled]', err));

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true }, pingInterval: 20000, pingTimeout: 25000 });
app.set('io', io);
app.set('table', table);

app.use('/api', router);

app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That file is too large.' });
  console.error('[api]', err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

await initDb();
setupSockets(io);

const PORT = Number(process.env.PORT || 4000);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Aasiom Table server running on http://localhost:${PORT}`);
  console.log(`Transcription: ${process.env.TRANSCRIBE_API_KEY ? 'server (Whisper)' : 'on-device only (set TRANSCRIBE_API_KEY to enable)'}`);
});

// Keep-alive: Render's free tier sleeps after 15 min without incoming traffic.
// Pinging our own public URL every 10 min keeps it awake. Render sets RENDER_EXTERNAL_URL automatically.
const KEEP_ALIVE_URL = process.env.KEEP_ALIVE_URL || process.env.RENDER_EXTERNAL_URL;
if (KEEP_ALIVE_URL && process.env.KEEP_ALIVE !== 'off') {
  const ping = () =>
    fetch(`${KEEP_ALIVE_URL.replace(/\/+$/, '')}/api/health`)
      .then((r) => console.log(`[keep-alive] ${r.status} ${new Date().toISOString()}`))
      .catch((e) => console.warn('[keep-alive] failed:', e.message));
  setInterval(ping, 10 * 60 * 1000);
  console.log(`Keep-alive: pinging ${KEEP_ALIVE_URL}/api/health every 10 minutes`);
}
