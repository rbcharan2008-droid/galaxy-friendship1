/* ============================================================
   GALAXY SURPRISE — cinematic interaction engine
   Vanilla JS. No dependencies.
   ============================================================ */

(function () {
  'use strict';

  /* ---------------------------------------------------------
     helpers
  --------------------------------------------------------- */
  const $ = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  const html = document.documentElement;
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduceMotion = reduceQuery.matches;

  /* ---------------------------------------------------------
     element refs
  --------------------------------------------------------- */
  const starCanvas = $('starfield');
  const cursorCanvas = $('cursorfield');
  const sctx = starCanvas.getContext('2d');
  const cctx = cursorCanvas.getContext('2d');
  const nebulas = Array.from(document.querySelectorAll('.nebula'));

  const opening = $('opening');
  const surprise = $('surprise');
  const enterBtn = $('enterBtn');
  const countdown = $('countdown');
  const countNum = $('countNum');
  const countRing = $('countRing');
  const flash = $('flash');
  const subtitleText = $('subtitleText');
  const caret = document.querySelector('.caret');
  const heroTitle = $('heroTitle');
  const replayBtn = $('replayBtn');
  const messageTitle = $('messageTitle');
  const acts = Array.from(document.querySelectorAll('.act'));

  /* ---------------------------------------------------------
     glow sprites (pre-rendered, cheap to blit)
  --------------------------------------------------------- */
  const COLORS = ['168,139,250', '96,165,250', '228,222,255', '125,211,252', '199,164,255'];
  const spriteCache = new Map();

  function sprite(rgb) {
    let cached = spriteCache.get(rgb);
    if (cached) return cached;
    const size = 96;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grd.addColorStop(0, 'rgba(' + rgb + ',1)');
    grd.addColorStop(0.18, 'rgba(' + rgb + ',0.72)');
    grd.addColorStop(0.45, 'rgba(' + rgb + ',0.2)');
    grd.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    spriteCache.set(rgb, c);
    cached = c;
    return cached;
  }

  /* ---------------------------------------------------------
     cosmic view state
  --------------------------------------------------------- */
  const view = {
    w: 0, h: 0, dpr: 1,
    stars: [], dust: [], shooters: [],
    warp: 0, warpTarget: 0,
    px: 0.5, py: 0.5,
    tx: 0.5, ty: 0.5,
    time: 0, lastT: 0, rafId: 0,
    nextShooter: 2.5
  };

  const pointer = { x: 0, y: 0, active: false };
  const sparks = [];
  let lastSparkAt = 0;

  function buildField() {
    const area = view.w * view.h;
    const cap = reduceMotion ? 110 : (view.w < 720 ? 250 : 460);
    const count = clamp(Math.round(area / 4300), 70, cap);

    const stars = [];
    for (let i = 0; i < count; i++) {
      const z = Math.pow(Math.random(), 0.72);
      const sx = Math.random() * view.w;
      const sy = Math.random() * view.h;
      stars.push({
        x: sx, y: sy, ox: sx, oy: sy,
        z: 0.22 + z * 0.78,
        r: 0.45 + z * z * 2.0,
        tw: Math.random() * Math.PI * 2,
        tws: 0.5 + Math.random() * 1.9,
        col: COLORS[Math.floor(Math.random() * COLORS.length)],
        drift: 2.4 + z * 12,
        bright: z > 0.6
      });
    }
    view.stars = stars;

    const dustCount = reduceMotion ? 0 : (view.w < 720 ? 13 : 26);
    const dust = [];
    for (let i = 0; i < dustCount; i++) {
      dust.push({
        x: Math.random() * view.w,
        y: Math.random() * view.h,
        vx: (Math.random() - 0.5) * 0.1,
        vy: -(0.05 + Math.random() * 0.14),
        size: 28 + Math.random() * 78,
        col: COLORS[Math.floor(Math.random() * COLORS.length)],
        a: 0.1 + Math.random() * 0.16,
        ph: Math.random() * Math.PI * 2,
        sp: 0.25 + Math.random() * 0.5
      });
    }
    view.dust = dust;
    view.shooters = [];
  }

  function resize() {
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);

    [starCanvas, cursorCanvas].forEach((canvas) => {
      canvas.width = Math.max(1, Math.round(view.w * view.dpr));
      canvas.height = Math.max(1, Math.round(view.h * view.dpr));
      canvas.style.width = view.w + 'px';
      canvas.style.height = view.h + 'px';
      canvas.getContext('2d').setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    });

    if (!pointer.active) {
      pointer.x = view.w / 2;
      pointer.y = view.h / 2;
    }
    buildField();
  }

  /* ---------------------------------------------------------
     drawing
  --------------------------------------------------------- */
  function respawnNearCentre(s, cx, cy) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * 70;
    s.x = cx + Math.cos(angle) * radius;
    s.y = cy + Math.sin(angle) * radius;
    s.ox = s.x;
    s.oy = s.y;
  }

  function drawStars(k) {
    const ctx = sctx;
    const W = view.w;
    const H = view.h;
    const cx = W / 2;
    const cy = H / 2;
    const warp = view.warp;
    const t = view.time;

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    const drift = reduceMotion ? 0.28 : 1;
    const margin = 42;

    for (let i = 0; i < view.stars.length; i++) {
      const s = view.stars[i];
      const fromX = s.x;
      const fromY = s.y;

      // slow drift across the void
      s.y += s.drift * 0.055 * k * drift;
      s.x += s.drift * 0.014 * k * drift;

      // hyperspace push — stars race outward from centre
      if (warp > 0.001) {
        const push = 1 + warp * 0.17 * s.z * k;
        s.x = cx + (s.x - cx) * push;
        s.y = cy + (s.y - cy) * push;
      }

      const outside = s.x < -margin || s.x > W + margin || s.y < -margin || s.y > H + margin;
      if (outside) {
        if (warp > 0.3) {
          respawnNearCentre(s, cx, cy);
        } else {
          if (s.x < -margin) s.x = W + margin;
          else if (s.x > W + margin) s.x = -margin;
          if (s.y < -margin) s.y = H + margin;
          else if (s.y > H + margin) s.y = -margin;
        }
      }

      const twinkle = 0.55 + 0.45 * Math.sin(t * s.tws + s.tw);
      const alpha = clamp((0.3 + s.z * 0.62) * twinkle, 0, 1);

      const dx = s.x - fromX;
      const dy = s.y - fromY;
      const travel = Math.abs(dx) + Math.abs(dy);

      if (warp > 0.06 && travel > 2.2 && s.z > 0.33) {
        // motion streak
        ctx.strokeStyle = 'rgba(' + s.col + ',' + (alpha * 0.8).toFixed(3) + ')';
        ctx.lineWidth = Math.max(0.55, s.r * 0.8);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(fromX, fromY);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      } else if (s.bright) {
        const halo = sprite(s.col);
        const size = s.r * 9.5;
        ctx.globalAlpha = clamp(alpha * 1.1, 0, 1);
        ctx.drawImage(halo, s.x - size / 2, s.y - size / 2, size, size);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(' + s.col + ',' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ---- shooting stars ----
    if (!reduceMotion) {
      view.nextShooter -= k * 0.0166;
      if (view.nextShooter <= 0) {
        view.nextShooter = 4.5 + Math.random() * 7;
        const fromLeft = Math.random() > 0.45;
        view.shooters.push({
          x: fromLeft ? -80 : W + 80,
          y: Math.random() * H * 0.6,
          vx: (fromLeft ? 1 : -1) * (7.5 + Math.random() * 5),
          vy: 2.2 + Math.random() * 2.6,
          life: 1,
          len: 90 + Math.random() * 130
        });
      }
    }

    for (let i = view.shooters.length - 1; i >= 0; i--) {
      const sh = view.shooters[i];
      sh.x += sh.vx * k;
      sh.y += sh.vy * k;
      sh.life -= 0.0095 * k;

      if (sh.life <= 0 || sh.x < -260 || sh.x > W + 260 || sh.y > H + 260) {
        view.shooters.splice(i, 1);
        continue;
      }

      const a = Math.sin(clamp(sh.life, 0, 1) * Math.PI);
      const norm = Math.hypot(sh.vx, sh.vy) || 1;
      const ex = sh.x - (sh.vx / norm) * sh.len;
      const ey = sh.y - (sh.vy / norm) * sh.len;

      const grad = ctx.createLinearGradient(sh.x, sh.y, ex, ey);
      grad.addColorStop(0, 'rgba(236,230,255,' + a.toFixed(3) + ')');
      grad.addColorStop(0.32, 'rgba(168,139,250,' + (a * 0.55).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(96,165,250,0)');

      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sh.x, sh.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }

    // ---- cosmic dust ----
    for (let i = 0; i < view.dust.length; i++) {
      const d = view.dust[i];
      d.x += d.vx * 6 * k;
      d.y += d.vy * 6 * k;

      if (d.y < -d.size) { d.y = H + d.size; d.x = Math.random() * W; }
      if (d.x < -d.size) d.x = W + d.size;
      if (d.x > W + d.size) d.x = -d.size;

      const pulse = 0.55 + 0.45 * Math.sin(t * d.sp + d.ph);
      ctx.globalAlpha = clamp(d.a * pulse, 0, 1);
      const halo = sprite(d.col);
      ctx.drawImage(halo, d.x - d.size / 2, d.y - d.size / 2, d.size, d.size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function spawnSpark(x, y) {
    if (sparks.length > 150) return;
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.12 + Math.random() * 0.5;
    sparks.push({
      x: x, y: y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 9 + Math.random() * 24,
      col: COLORS[Math.floor(Math.random() * COLORS.length)],
      life: 1,
      ttl: 0.65 + Math.random() * 0.85,
      a: 0.32 + Math.random() * 0.42
    });
  }

  function drawSparks(dt) {
    const ctx = cctx;
    const W = view.w;
    const H = view.h;

    ctx.clearRect(0, 0, W, H);

    if (pointer.active) {
      // soft aura that follows the cursor
      const aura = sprite('168,139,250');
      const size = 230;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.1 + 0.04 * Math.sin(view.time * 2.2);
      ctx.drawImage(aura, pointer.x - size / 2, pointer.y - size / 2, size, size);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    if (!sparks.length) return;

    const step = dt * 0.001;
    ctx.globalCompositeOperation = 'lighter';

    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life -= step / p.ttl;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }

      p.x += p.vx * step * 60;
      p.y += p.vy * step * 60;
      p.vx *= 0.986;
      p.vy *= 0.986;
      p.vy -= 0.014 * step * 60;

      const fade = Math.sin(clamp(p.life, 0, 1) * Math.PI);
      const size = p.size * (0.65 + 0.5 * p.life);
      const halo = sprite(p.col);

      ctx.globalAlpha = clamp(p.a * fade, 0, 1);
      ctx.drawImage(halo, p.x - size / 2, p.y - size / 2, size, size);
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ---------------------------------------------------------
     main render loop
  --------------------------------------------------------- */
  function frame(ts) {
    view.rafId = requestAnimationFrame(frame);
    if (!view.lastT) view.lastT = ts;

    let dt = ts - view.lastT;
    view.lastT = ts;
    if (dt > 64) dt = 64;
    const k = dt / 16.6667;
    view.time += dt * 0.001;

    // hyperspace easing
    const target = view.warpTarget;
    const rate = target > view.warp ? 0.13 : 0.03;
    view.warp += (target - view.warp) * Math.min(1, rate * k);
    if (Math.abs(target - view.warp) < 0.0015) view.warp = target;

    // pointer smoothing
    view.px += (view.tx - view.px) * Math.min(1, 0.055 * k);
    view.py += (view.ty - view.py) * Math.min(1, 0.055 * k);

    // nebula drift + parallax
    if (!reduceMotion) {
      for (let i = 0; i < nebulas.length; i++) {
        const el = nebulas[i];
        const depth = parseFloat(el.dataset.depth || '0.6');
        const t = view.time;
        const ox = (view.px - 0.5) * 96 * depth + Math.sin(t * 0.05 * depth + depth * 5) * 24 * depth;
        const oy = (view.py - 0.5) * 72 * depth + Math.cos(t * 0.044 * depth + depth * 3) * 20 * depth;
        const sc = 1 + Math.sin(t * 0.03 * depth + depth * 7) * 0.035;
        el.style.transform =
          'translate3d(' + ox.toFixed(2) + 'px,' + oy.toFixed(2) + 'px,0) scale(' + sc.toFixed(3) + ')';
      }
    }

    // gentle 3D rotation of the opening heading
    if (!reduceMotion && heroTitle && !opening.classList.contains('is-gone')) {
      const ry = (view.px - 0.5) * 26 + Math.sin(view.time * 0.42) * 4.5;
      const rx = -((view.py - 0.5) * 18) + Math.cos(view.time * 0.33) * 3.2;
      heroTitle.style.setProperty('--rx', rx.toFixed(2) + 'deg');
      heroTitle.style.setProperty('--ry', ry.toFixed(2) + 'deg');
    }

    drawStars(k);
    drawSparks(dt);
  }

  /* ---------------------------------------------------------
     input
  --------------------------------------------------------- */
  function handlePointer(x, y) {
    if (reduceMotion) return;
    pointer.x = x;
    pointer.y = y;
    pointer.active = true;
    view.tx = clamp(x / view.w, 0, 1);
    view.ty = clamp(y / view.h, 0, 1);

    const now = performance.now();
    if (now - lastSparkAt > 26) {
      lastSparkAt = now;
      spawnSpark(x, y);
      if (Math.random() > 0.62) {
        spawnSpark(x + (Math.random() - 0.5) * 16, y + (Math.random() - 0.5) * 16);
      }
    }
  }

  window.addEventListener('pointermove', (e) => handlePointer(e.clientX, e.clientY), { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches[0]) handlePointer(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resize();
      updateParallax();
    }, 120);
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (view.rafId) cancelAnimationFrame(view.rafId);
      view.rafId = 0;
    } else if (!view.rafId) {
      view.lastT = 0;
      view.rafId = requestAnimationFrame(frame);
    }
  });

  if (reduceQuery.addEventListener) {
    reduceQuery.addEventListener('change', (e) => {
      reduceMotion = e.matches;
      sparks.length = 0;
      buildField();
      if (reduceMotion && heroTitle) {
        heroTitle.style.setProperty('--rx', '0deg');
        heroTitle.style.setProperty('--ry', '0deg');
      }
    });
  }

  /* ---------------------------------------------------------
     subtitle typing
  --------------------------------------------------------- */
  const PHRASES = [
    'A little surprise is waiting for you in the stars.',
    'Something quiet, something bright — meant only for you.',
    'The universe kept a secret, and it is about to open.'
  ];

  const typing = { timer: 0, idx: 0, char: 0, deleting: false, alive: false };

  function startTyping(delay) {
    typing.alive = true;
    typing.idx = 0;
    typing.char = 0;
    typing.deleting = false;
    typing.timer = setTimeout(typeLoop, delay);
  }

  function typeLoop() {
    if (!typing.alive) return;
    const phrase = PHRASES[typing.idx];

    if (!typing.deleting) {
      typing.char += 1;
      subtitleText.textContent = phrase.slice(0, typing.char);
      if (typing.char >= phrase.length) {
        typing.deleting = true;
        typing.timer = setTimeout(typeLoop, 2100);
        return;
      }
      typing.timer = setTimeout(typeLoop, 40 + Math.random() * 36);
    } else {
      typing.char -= 1;
      subtitleText.textContent = phrase.slice(0, typing.char);
      if (typing.char <= 0) {
        typing.deleting = false;
        typing.idx = (typing.idx + 1) % PHRASES.length;
        typing.timer = setTimeout(typeLoop, 460);
        return;
      }
      typing.timer = setTimeout(typeLoop, 18 + Math.random() * 16);
    }
  }

  function stopTyping() {
    typing.alive = false;
    clearTimeout(typing.timer);
    if (caret) caret.classList.add('is-hidden');
  }

  /* ---------------------------------------------------------
     countdown
  --------------------------------------------------------- */
  function runCountdown() {
    return new Promise((resolve) => {
      countdown.hidden = false;
      void countdown.offsetWidth;
      countdown.classList.add('is-on');

      const steps = ['3', '2', '1'];
      let i = 0;

      const step = () => {
        if (i >= steps.length) {
          setTimeout(() => {
            countdown.classList.remove('is-on');
            setTimeout(() => {
              countdown.hidden = true;
              resolve();
            }, 420);
          }, 160);
          return;
        }

        countNum.textContent = steps[i];
        countNum.classList.remove('pop');
        void countNum.offsetWidth;
        countNum.classList.add('pop');

        if (countRing) {
          countRing.classList.remove('pulse');
          void countRing.offsetWidth;
          countRing.classList.add('pulse');
        }

        i += 1;
        setTimeout(step, 850);
      };

      setTimeout(step, 380);
    });
  }

  /* ---------------------------------------------------------
     text splitting + scroll reveal
  --------------------------------------------------------- */
  function splitChars(el) {
    const text = el.textContent || '';
    el.textContent = '';
    const frag = document.createDocumentFragment();
    let index = 0;

    text.split(' ').forEach((word, wordIndex, all) => {
      if (word.length) {
        const holder = document.createElement('span');
        holder.className = 'word';
        for (const ch of word) {
          const span = document.createElement('span');
          span.className = 'char';
          span.style.setProperty('--i', String(index));
          span.textContent = ch;
          holder.appendChild(span);
          index += 1;
        }
        frag.appendChild(holder);
      }
      if (wordIndex < all.length - 1) {
        frag.appendChild(document.createTextNode(' '));
        index += 1;
      }
    });

    el.appendChild(frag);
    el.classList.add('char-split');
  }

  function splitWords(el) {
    const words = (el.textContent || '').trim().split(/\s+/).filter(Boolean);
    el.textContent = '';
    words.forEach((word, index) => {
      const wrap = document.createElement('span');
      wrap.className = 'word';
      const inner = document.createElement('span');
      inner.className = 'word__in';
      inner.style.setProperty('--i', String(index));
      inner.textContent = word;
      wrap.appendChild(inner);
      el.appendChild(wrap);
      if (index < words.length - 1) el.appendChild(document.createTextNode(' '));
    });
    el.classList.add('word-split');
  }

  let revealObserver = null;

  function setupReveals() {
    const targets = [];

    if (messageTitle) {
      splitChars(messageTitle);
      targets.push(messageTitle);
    }

    document.querySelectorAll('.message-lead, .message-line, .signature').forEach((el) => {
      splitWords(el);
      targets.push(el);
    });

    document.querySelectorAll('.ghost-btn, .footer-note').forEach((el) => {
      if (!el.hasAttribute('data-reveal')) el.setAttribute('data-reveal', '');
      targets.push(el);
    });

    if (!('IntersectionObserver' in window)) {
      targets.forEach((el) => el.classList.add('is-revealed'));
      return;
    }

    revealObserver = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-revealed');
        obs.unobserve(entry.target);
      });
    }, { threshold: 0.2, rootMargin: '0px 0px -6% 0px' });

    targets.forEach((el) => revealObserver.observe(el));
  }

  /* ---------------------------------------------------------
     parallax
  --------------------------------------------------------- */
  let scrollQueued = false;

  function updateParallax() {
    if (reduceMotion) {
      acts.forEach((act) => act.style.setProperty('--par', '0px'));
      return;
    }
    const vh = window.innerHeight || 1;
    const scrolled = window.scrollY || window.pageYOffset || 0;
    acts.forEach((act) => {
      const centre = act.offsetTop + act.offsetHeight / 2;
      const norm = clamp((centre - scrolled - vh / 2) / vh, -1.4, 1.4);
      act.style.setProperty('--par', (norm * -24).toFixed(2) + 'px');
    });
  }

  window.addEventListener('scroll', () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      updateParallax();
    });
  }, { passive: true });

  /* ---------------------------------------------------------
     soundtrack (./song.mp3)
  --------------------------------------------------------- */
  const audio = $('song');
  const music = $('music');
  const musicToggle = $('musicToggle');
  const musicMute = $('musicMute');
  const musicState = $('musicState');

  const TARGET_VOLUME = 0.7;
  let audioDead = false;
  let started = false;

  audio.volume = TARGET_VOLUME;
  audio.muted = false;

  function markAudioDead() {
    if (audioDead) return;
    audioDead = true;
    music.dataset.state = 'error';
    music.dataset.muted = 'false';
    musicState.textContent = 'music unavailable';
    music.title = 'Could not load ./song.mp3 — the rest of the experience still works.';
    musicToggle.disabled = true;
    musicMute.disabled = true;
    musicToggle.setAttribute('aria-label', 'Music unavailable');
  }

  function syncMusic() {
    if (audioDead) return;
    const playing = !audio.paused && !audio.ended;
    const touched = audio.currentTime > 0.05;

    music.dataset.state = playing ? 'playing' : (touched ? 'paused' : 'idle');
    music.dataset.muted = String(audio.muted || audio.volume === 0);

    musicToggle.setAttribute('aria-pressed', String(playing));
    musicToggle.setAttribute('aria-label', playing ? 'Pause music' : 'Play music');
    musicMute.setAttribute('aria-pressed', String(audio.muted));
    musicMute.setAttribute('aria-label', audio.muted ? 'Unmute music' : 'Mute music');

    if (playing) musicState.textContent = audio.muted ? 'muted' : 'now playing';
    else musicState.textContent = touched ? 'paused' : 'music off';
  }

  function startMusic() {
    if (audioDead) return;
    if (audioFailedGracefully()) return;

    try {
      audio.volume = TARGET_VOLUME;
      const attempt = audio.play();

      if (attempt && typeof attempt.then === 'function') {
        attempt.then(() => {
          started = true;
          syncMusic();
        }).catch((err) => {
          const name = err && err.name;
          if (name === 'NotAllowedError') {
            // Autoplay still blocked — the next explicit tap will start it.
            musicState.textContent = 'tap to play';
          } else if (name === 'AbortError') {
            // Interrupted by another play/pause; ignore.
          } else {
            markAudioDead();
          }
          syncMusic();
        });
      }
    } catch (err) {
      markAudioDead();
    }
  }

  function audioFailedGracefully() {
    return audioDead || (audio.error && audio.error.code);
  }

  audio.addEventListener('error', markAudioDead);
  audio.addEventListener('play', syncMusic);
  audio.addEventListener('pause', syncMusic);
  audio.addEventListener('volumechange', syncMusic);
  audio.addEventListener('playing', syncMusic);
  audio.addEventListener('loadedmetadata', () => {
    audio.volume = TARGET_VOLUME;
    syncMusic();
  });

  musicToggle.addEventListener('click', () => {
    if (audioDead) return;
    if (audio.paused) startMusic();
    else audio.pause();
  });

  musicMute.addEventListener('click', () => {
    if (audioDead) return;
    audio.muted = !audio.muted;
    syncMusic();
  });

  /* ---------------------------------------------------------
     experience flow
  --------------------------------------------------------- */
  let busy = false;
  let entered = false;

  function triggerFlash() {
    flash.classList.remove('is-firing');
    void flash.offsetWidth;
    flash.classList.add('is-firing');
  }

  function revealSurprise() {
    surprise.hidden = false;
    entered = true;

    html.classList.remove('is-locked');
    document.body.classList.remove('is-locked');
    window.scrollTo(0, 0);

    requestAnimationFrame(() => {
      surprise.classList.add('is-in');
      setupReveals();
      if (messageTitle) messageTitle.classList.add('is-revealed');
      updateParallax();
    });
  }

  async function enterExperience() {
    if (busy || entered) return;
    busy = true;
    enterBtn.disabled = true;

    startMusic(); // loaded inside the click gesture — respects autoplay rules
    stopTyping();

    opening.classList.add('is-dimmed');
    await wait(480);

    await runCountdown();

    // cinematic hyperspace transition
    view.warpTarget = reduceMotion ? 0 : 1;
    triggerFlash();
    opening.classList.add('is-gone');

    await wait(reduceMotion ? 460 : 700);

    revealSurprise();
    view.warpTarget = 0;
    busy = false;
  }

  function replay() {
    entered = false;
    busy = false;

    if (revealObserver) {
      revealObserver.disconnect();
      revealObserver = null;
    }

    surprise.classList.remove('is-in');
    surprise.hidden = true;

    document.querySelectorAll('.is-revealed').forEach((el) => el.classList.remove('is-revealed'));
    document.querySelectorAll('[data-reveal]').forEach((el) => el.classList.remove('is-revealed'));

    window.scrollTo(0, 0);
    html.classList.add('is-locked');
    document.body.classList.add('is-locked');

    opening.classList.remove('is-dimmed', 'is-gone');
    enterBtn.disabled = false;

    countdown.hidden = true;
    countdown.classList.remove('is-on');
    flash.classList.remove('is-firing');
    view.warpTarget = 0;

    if (caret) caret.classList.remove('is-hidden');
    subtitleText.textContent = '';
    startTyping(520);
  }

  enterBtn.addEventListener('click', enterExperience);
  replayBtn.addEventListener('click', replay);

  /* ---------------------------------------------------------
     boot
  --------------------------------------------------------- */
  resize();
  syncMusic();
  startTyping(1000);
  view.rafId = requestAnimationFrame(frame);
})();
