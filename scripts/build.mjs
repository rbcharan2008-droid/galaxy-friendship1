/**
 * Build / integrity check for the Galaxy Surprise static site.
 * The site ships as a self-contained index.html + song.mp3, so "building"
 * means verifying every required piece of the experience is present.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const notes = [];

const index = await readFile(path.join(ROOT, 'index.html'), 'utf8').catch(() => {
  failures.push('index.html is missing');
  return '';
});

const required = [
  ['opening heading', 'Hey You!'],
  ['neon call to action', 'Click Here &amp; Observe ✨'],
  ['music source', 'src="./song.mp3"'],
  ['message title', 'Thank You for Coming Into My Life!'],
  ['message line 1', 'Some people enter our lives unexpectedly and make ordinary moments more beautiful.'],
  ['message line 2', 'Thank you for the smiles, conversations, laughter and all those little moments.'],
  ['message line 3', 'I may not say it every day, but your presence is something I truly appreciate.'],
  ['message line 4', 'May your life always be filled with happiness, success and countless reasons to smile.'],
  ['play music control', 'id="playMusicBtn"'],
  ['play music label', 'Play Music 🎵'],
  ['upload song control', 'id="uploadSongBtn"'],
  ['upload song label', 'Upload Song 🎧'],
  ['upload dock control', 'id="musicUploadBtn"'],
  ['upload file input', 'id="songUpload"'],
  ['music quote panel', 'id="musicQuotes"'],
  ['music quote text', 'id="musicQuoteText"'],
  ['music track label', 'id="musicTrack"'],
  ['music locked until entry', 'data-locked="true"'],
  ['permanent song storage', 'galaxy-surprise-audio'],
  ['signature', 'Keep Smiling &amp; Stay Happy!'],
  ['replay control', 'id="replayBtn"'],
  ['inline styles', '<style>'],
  ['inline script', '<script>']
];

// index.html may express the apostrophe literally instead of the entity.
const normalised = index.replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

for (const [label, needle] of required) {
  const probe = needle.replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
  if (!normalised.includes(probe)) failures.push(`index.html is missing the ${label}`);
}

if (index.length < 30000) failures.push(`index.html looks incomplete (${index.length} bytes)`);

for (const marker of ['setupReveals', 'runCountdown', 'TARGET_VOLUME', 'startTyping', 'markAudioDead', 'playMusicBtn', 'onSongChosen', 'loadTrack', 'reviveMusic', 'handleAudioError', 'QUOTES', 'paintQuote', 'syncQuoteTicker', 'musicUnlocked', 'SONG_DB_NAME', 'savePermanentSong', 'restorePermanentSong', 'persistPlayingSong']) {
  if (!index.includes(marker)) failures.push(`inline script is missing "${marker}"`);
}
for (const marker of ['.glass-card', '.neon-btn', '@keyframes countPop', '.music', '.music-cta--ghost', '.music__file', '.music__quotes', '.music__track', '.music[data-locked="true"]']) {
  if (!index.includes(marker)) failures.push(`inline styles are missing "${marker}"`);
}

const audio = await stat(path.join(ROOT, 'song.mp3')).catch(() => null);
if (!audio) failures.push('song.mp3 is missing');
else if (!audio.isFile() || audio.size < 2048) failures.push('song.mp3 is empty or unreadable');
else notes.push(`song.mp3 ${(audio.size / 1024).toFixed(0)} KB`);

const head = audio ? (await readFile(path.join(ROOT, 'song.mp3'))).subarray(0, 3) : Buffer.alloc(0);
const isMp3 = (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
if (audio && !isMp3) failures.push('song.mp3 does not start with a valid MP3/ID3 header');

if (audio) {
  const tail = await readFile(path.join(ROOT, 'song.mp3'));
  if (tail.subarray(-2).toString('latin1') !== 'TAG' && tail[tail.length - 2] !== 0xff && !isFinite(tail.length)) {
    // informative only
  }
}

if (failures.length) {
  console.error('Build verification failed:');
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}

console.log(`Galaxy Surprise ready — index.html ${(index.length / 1024).toFixed(1)} KB${notes.length ? ', ' + notes.join(', ') : ''}`);
