const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MAX_LEN = 80;
const COOLDOWN_MS = 600;
const MSG_TTL_MS = 14000;
const LEADER_TOP = 5;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const ALLOWED_MIME = /^image\/(png|jpe?g|gif|webp)$/;

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname).toLowerCase().match(/^\.(png|jpe?g|gif|webp)$/) || ['.png'])[0];
      cb(null, crypto.randomUUID() + ext);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.test(file.mimetype)) cb(null, true);
    else cb(new Error('IMAGE_ONLY'));
  }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1h' }));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'input.html')));
app.get('/display', (req, res) => res.sendFile(path.join(__dirname, 'public', 'display.html')));

app.post('/upload', (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'NO_FILE' });
    res.json({ url: '/uploads/' + req.file.filename });
  });
});

const lastSentAt = new Map();      // socketId → ts
const players = new Map();         // playerId → { name, score }
const activeMessages = new Map();  // msgId → { text, normalized, imageUrl, ts, ownerId }

function normalize(s) {
  return s.replace(/\s+/g, '').toLowerCase();
}

function leaderboard() {
  return Array.from(players.entries())
    .filter(([, p]) => p.score > 0)
    .map(([id, p]) => ({ id, name: p.name, score: p.score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, LEADER_TOP);
}

function broadcastLeaderboard() {
  io.emit('leaderboard', leaderboard());
}

function unlinkUploadedImage(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return;
  if (!imageUrl.startsWith('/uploads/') || imageUrl.includes('..')) return;
  const filename = imageUrl.slice('/uploads/'.length);
  if (!/^[A-Za-z0-9._-]+$/.test(filename)) return;
  fs.unlink(path.join(UPLOAD_DIR, filename), () => {}); // best-effort
}

setInterval(() => {
  const now = Date.now();
  for (const [id, m] of activeMessages) {
    if (now - m.ts > MSG_TTL_MS) {
      activeMessages.delete(id);
      unlinkUploadedImage(m.imageUrl);
    }
  }
}, 2000);

io.on('connection', (socket) => {
  const auth = socket.handshake.auth || {};
  const playerId = String(auth.playerId || '').slice(0, 64) || crypto.randomUUID();
  const rawName = String(auth.name || '익명').trim().slice(0, 16);
  const name = rawName || '익명';

  const existing = players.get(playerId);
  if (existing) existing.name = name;
  else players.set(playerId, { name, score: 0 });

  socket.data.playerId = playerId;
  socket.emit('hello', { playerId, score: players.get(playerId).score });
  socket.emit('leaderboard', leaderboard());
  socket.emit('activeSync', Array.from(activeMessages.entries()).map(([id, m]) => ({
    id, text: m.text, imageUrl: m.imageUrl, ts: m.ts
  })));

  socket.on('rename', (newName) => {
    const n = String(newName || '').trim().slice(0, 16);
    if (!n) return;
    const p = players.get(playerId);
    if (!p) return;
    p.name = n;
    broadcastLeaderboard();
  });

  socket.on('cheer', (payload) => {
    if (!payload || typeof payload !== 'object') return;
    const text = typeof payload.text === 'string' ? payload.text : '';
    const trimmed = text.trim().slice(0, MAX_LEN);
    if (!trimmed) return;

    const now = Date.now();
    if ((lastSentAt.get(socket.id) || 0) + COOLDOWN_MS > now) return;
    lastSentAt.set(socket.id, now);

    // POP 판정 — 동일 텍스트(공백/대소문자 무시) 활성 메시지 + 본인 메시지 아님
    const norm = normalize(trimmed);
    let popTargetId = null;
    let popTargetMsg = null;
    for (const [id, m] of activeMessages) {
      if (m.normalized === norm && m.ownerId !== playerId) {
        popTargetId = id;
        popTargetMsg = m;
        break;
      }
    }
    if (popTargetId) {
      activeMessages.delete(popTargetId);
      unlinkUploadedImage(popTargetMsg.imageUrl);
      const player = players.get(playerId);
      player.score += 1;
      io.emit('pop', {
        id: popTargetId,
        text: popTargetMsg.text,
        by: { id: playerId, name: player.name }
      });
      socket.emit('youPopped', { score: player.score, text: popTargetMsg.text });
      broadcastLeaderboard();
      return;
    }

    // 새 응원 등록
    const msgId = crypto.randomUUID();
    const rawUrl = typeof payload.imageUrl === 'string' ? payload.imageUrl : null;
    const safeImageUrl = (rawUrl && rawUrl.startsWith('/uploads/') && !rawUrl.includes('..')) ? rawUrl : null;
    activeMessages.set(msgId, {
      text: trimmed,
      normalized: norm,
      imageUrl: safeImageUrl,
      ts: now,
      ownerId: playerId
    });
    io.emit('cheer', { id: msgId, text: trimmed, imageUrl: safeImageUrl, ts: now });
  });

  socket.on('disconnect', () => lastSentAt.delete(socket.id));
});

server.listen(PORT, () => {
  console.log(`Cheering wall: http://localhost:${PORT}  (display: /display)`);
});
