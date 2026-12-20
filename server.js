/**
 * Tiny zero-dependency static server for the Galaxy Surprise experience.
 * Serves the repository root on 0.0.0.0:$PORT (default 3000).
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

/* ---------------------------------------------------------
   Shared permanent soundtrack (first upload wins for everyone)
--------------------------------------------------------- */
const SONG_BUCKET = 'songs';
const MAX_SONG_BYTES = 25 * 1024 * 1024;
const ACTIVE_SONG_ID = 1;
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';

function sharedSongConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

function supabaseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    ...extra
  };
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

function songRowToPublic(row) {
  const stamp = row.created_at ? Date.parse(row.created_at) : 0;
  return {
    name: row.name || 'uploaded song',
    mimeType: row.mime_type || 'audio/mpeg',
    createdAt: row.created_at || null,
    url: '/api/song/audio' + (Number.isFinite(stamp) && stamp ? `?v=${stamp}` : '')
  };
}

async function fetchActiveSongRow() {
  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/site_song?id=eq.${ACTIVE_SONG_ID}&select=id,name,storage_path,mime_type,created_at&limit=1`,
    {
      headers: supabaseHeaders({ Accept: 'application/json' }),
      signal: AbortSignal.timeout(12000)
    }
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const err = new Error('song lookup failed');
    err.status = response.status;
    err.detail = detail.slice(0, 400);
    throw err;
  }
  const rows = await response.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function readRequestBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve({ buffer: Buffer.concat(chunks), size, tooLarge }));
    req.on('error', reject);
  });
}

function ascii(buf, start, length) {
  return buf.subarray(start, start + length).toString('latin1');
}

function sniffAudio(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (ascii(buffer, 0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) {
    return { ext: 'mp3', mime: 'audio/mpeg' };
  }
  if (ascii(buffer, 0, 4) === 'RIFF' && ascii(buffer, 8, 4) === 'WAVE') {
    return { ext: 'wav', mime: 'audio/wav' };
  }
  if (ascii(buffer, 4, 4) === 'ftyp') {
    return { ext: 'm4a', mime: 'audio/mp4' };
  }
  if (ascii(buffer, 0, 4) === 'OggS') {
    return { ext: 'ogg', mime: 'audio/ogg' };
  }
  if (ascii(buffer, 0, 4) === 'fLaC') {
    return { ext: 'flac', mime: 'audio/flac' };
  }
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { ext: 'webm', mime: 'audio/webm' };
  }
  return null;
}

function cleanSongName(rawHeader, ext) {
  let name = '';
  try { name = decodeURIComponent(String(rawHeader || '')); } catch { name = String(rawHeader || ''); }
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) name = `uploaded-song.${ext}`;
  if (name.length > 120) {
    const dot = name.lastIndexOf('.');
    const suffix = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : '';
    name = name.slice(0, 120 - suffix.length) + suffix;
  }
  return name;
}

async function handleSongApi(req, res, requestUrl) {
  if (requestUrl.pathname === '/api/song/audio') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }
    if (!sharedSongConfigured()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No shared song stored');
      return;
    }
    try {
      const row = await fetchActiveSongRow();
      if (!row || !row.storage_path) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('No shared song stored');
        return;
      }
      const objectUrl = `${SUPABASE_URL}/storage/v1/object/public/${SONG_BUCKET}/${encodeURIComponent(row.storage_path)}`;
      res.writeHead(302, {
        Location: objectUrl,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end();
    } catch (err) {
      console.warn('[song] audio lookup failed:', err && err.status, err && err.message);
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Could not load the shared song');
    }
    return;
  }

  if (requestUrl.pathname !== '/api/song') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  if (req.method === 'GET') {
    if (!sharedSongConfigured()) {
      sendJson(res, 200, { ok: true, configured: false, song: null });
      return;
    }
    try {
      const row = await fetchActiveSongRow();
      sendJson(res, 200, {
        ok: true,
        configured: true,
        song: row ? songRowToPublic(row) : null
      });
    } catch (err) {
      console.warn('[song] read failed:', err && err.status, err && err.message);
      sendJson(res, 200, { ok: true, configured: false, song: null, reason: 'storage-not-ready' });
    }
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'GET, POST', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  if (!sharedSongConfigured()) {
    sendJson(res, 503, { ok: false, error: 'storage-not-configured' });
    return;
  }

  const declaredSize = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_SONG_BYTES) {
    req.resume();
    sendJson(res, 413, { ok: false, error: 'file-too-large', maxBytes: MAX_SONG_BYTES });
    return;
  }

  try {
    const existing = await fetchActiveSongRow();
    if (existing) {
      sendJson(res, 409, { ok: false, error: 'song-already-set', song: songRowToPublic(existing) });
      return;
    }
  } catch (err) {
    console.warn('[song] lookup before upload failed:', err && err.status, err && err.message);
    sendJson(res, 503, { ok: false, error: 'storage-not-ready' });
    return;
  }

  let body;
  try {
    body = await readRequestBody(req, MAX_SONG_BYTES);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: 'upload-read-failed' });
    return;
  }
  if (body.tooLarge) {
    sendJson(res, 413, { ok: false, error: 'file-too-large', maxBytes: MAX_SONG_BYTES });
    req.resume();
    return;
  }
  if (!body.buffer.length) {
    sendJson(res, 400, { ok: false, error: 'empty-upload' });
    return;
  }

  const audio = sniffAudio(body.buffer);
  if (!audio) {
    sendJson(res, 415, { ok: false, error: 'unsupported-audio' });
    return;
  }

  const name = cleanSongName(req.headers['x-song-name'], audio.ext);
  const objectPath = `song-${Date.now()}-${randomUUID()}.${audio.ext}`;

  let uploadResponse;
  try {
    uploadResponse = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${SONG_BUCKET}/${encodeURIComponent(objectPath)}`,
      {
        method: 'POST',
        headers: supabaseHeaders({
          'Content-Type': audio.mime,
          'Cache-Control': 'max-age=3600',
          'x-upsert': 'false'
        }),
        body: body.buffer,
        signal: AbortSignal.timeout(45000)
      }
    );
  } catch (err) {
    console.warn('[song] storage upload request failed:', err && err.message);
    sendJson(res, 502, { ok: false, error: 'storage-upload-failed' });
    return;
  }

  if (!uploadResponse.ok) {
    const detail = await uploadResponse.text().catch(() => '');
    console.warn('[song] storage upload failed:', uploadResponse.status, detail.slice(0, 300));
    sendJson(res, 502, { ok: false, error: 'storage-upload-failed' });
    return;
  }

  let insertResponse;
  try {
    insertResponse = await fetch(`${SUPABASE_URL}/rest/v1/site_song`, {
      method: 'POST',
      headers: supabaseHeaders({
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      }),
      body: JSON.stringify({
        id: ACTIVE_SONG_ID,
        name,
        storage_path: objectPath,
        mime_type: audio.mime
      }),
      signal: AbortSignal.timeout(15000)
    });
  } catch (err) {
    console.warn('[song] metadata request failed:', err && err.message);
    sendJson(res, 502, { ok: false, error: 'song-save-failed' });
    return;
  }

  if (insertResponse.status === 409) {
    try {
      const existing = await fetchActiveSongRow();
      sendJson(res, 409, {
        ok: false,
        error: 'song-already-set',
        song: existing ? songRowToPublic(existing) : null
      });
    } catch (err) {
      sendJson(res, 409, { ok: false, error: 'song-already-set', song: null });
    }
    return;
  }

  if (!insertResponse.ok) {
    const detail = await insertResponse.text().catch(() => '');
    console.warn('[song] metadata save failed:', insertResponse.status, detail.slice(0, 300));
    sendJson(res, 502, { ok: false, error: 'song-save-failed' });
    return;
  }

  let savedRows = null;
  try { savedRows = await insertResponse.json(); } catch (err) { /* representation may be empty */ }
  const savedRow = Array.isArray(savedRows) && savedRows[0] ? savedRows[0] : {
    name,
    mime_type: audio.mime,
    created_at: new Date().toISOString()
  };
  sendJson(res, 201, { ok: true, song: songRowToPublic(savedRow) });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

function resolveSafe(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const rel = path.normalize(decoded).replace(/^([/\\]|\.\.([/\\]|$))+/, '');
  const abs = path.join(ROOT, rel);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return null;
  return abs;
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url || '/', 'http://localhost');

    if (requestUrl.pathname === '/api/song' || requestUrl.pathname === '/api/song/audio') {
      await handleSongApi(req, res, requestUrl);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let target = resolveSafe(requestUrl.pathname);
    if (!target) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    let info = await stat(target).catch(() => null);
    if (info && info.isDirectory()) {
      target = path.join(target, 'index.html');
      info = await stat(target).catch(() => null);
    }

    if (!info || !info.isFile()) {
      const indexPath = path.join(ROOT, 'index.html');
      const fallback = await stat(indexPath).catch(() => null);
      if (requestUrl.pathname !== '/' && fallback && fallback.isFile()) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        if (req.method === 'HEAD') { res.end(); return; }
        createReadStream(indexPath).pipe(res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const isAudio = ext === '.mp3' || ext === '.ogg' || ext === '.wav';

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': info.size,
      'Accept-Ranges': isAudio ? 'bytes' : 'none',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });

    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(target).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Galaxy Surprise listening on http://${HOST}:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
