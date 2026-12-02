(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const gauss = () => {
    // Box–Muller
    const u = 1 - Math.random();
    const v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  /* ───────── Frame (rounded hairline rect) ───────── */
  const frame = $('.frame');
  const frameRect = $('.frame__rect');

  function buildFrame() {
    const w = frame.clientWidth;
    const h = frame.clientHeight;
    const r = Math.min(32, Math.max(20, window.innerWidth * 0.03));
    frameRect.setAttribute('x', 0.5);
    frameRect.setAttribute('y', 0.5);
    frameRect.setAttribute('width', Math.max(0, w - 1));
    frameRect.setAttribute('height', Math.max(0, h - 1));
    frameRect.setAttribute('rx', r);
  }

  /* ───────── Pager: one wheel / swipe / key = one page ───────── */
  const pages = $$('.page');
  const TRANSITION_MS = 1100;
  let current = -1;
  let locked = false;

  // nebula state, read by the star renderer
  const nebula = { target: 0, value: 0, pulse: 0, dir: 1 };

  function go(index) {
    const next = Math.max(0, Math.min(pages.length - 1, index));
    if (next === current) return;
    nebula.dir = next > current ? 1 : -1;
    current = next;

    pages.forEach((page, i) => {
      const active = i === current;
      page.classList.toggle('is-active', active);
      page.classList.toggle('is-above', i < current);
      page.inert = !active;
    });

    // entering from above starts an inner scroller at its top, from below at its bottom
    const scroller = pages[current].querySelector('[data-scroll]');
    if (scroller) scroller.scrollTop = nebula.dir > 0 ? 0 : scroller.scrollHeight;

    nebula.target = pages[current].id === 'history' ? 1 : 0;
    nebula.pulse = 1;
    if (reduceMotion) nebula.value = nebula.target;

    if (pages[current].id === 'members') launchComets();
    else clearComets();

    if (pages[current].id === 'project') opsStart();
    else opsStop();

    resetGauge();
    updateRail();
    history.replaceState(null, '', current === 0 ? location.pathname : `#${pages[current].id}`);

    locked = true;
    setTimeout(() => (locked = false), reduceMotion ? 50 : TRANSITION_MS);
    if (reduceMotion) requestAnimationFrame(() => drawStars());
  }

  const step = (d) => {
    if (!locked) go(current + d);
  };

  // a page may hold an inner scroller ([data-scroll]); it scrolls first, then the pager takes over
  const scrollerOf = (page) => page.querySelector('[data-scroll]');
  function canScroll(el, dir) {
    if (!el || el.scrollHeight <= el.clientHeight + 1) return false;
    if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return false;
    return dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 1;
  }

  /* ───────── Page gauge: scroll fills it, a full gauge flips the page, idle drains it ───────── */
  const WHEEL_PX = 520; // wheel distance for a full gauge
  const TOUCH_FRAC = 0.24; // drag distance (fraction of viewport height) for a full gauge
  const DRAIN_PER_S = 1.6;
  const HOLD_MS = 140; // grace period before draining starts

  const gaugeEl = $('.gauge');
  const gaugeFill = gaugeEl.querySelector('.gauge__fill');
  const gaugeLabel = gaugeEl.querySelector('.gauge__label');
  const gauge = { c: 0, dir: 1, lastInput: 0, raf: 0, last: 0 };

  const hasTarget = (dir) => current + dir >= 0 && current + dir < pages.length;

  function renderGauge() {
    gaugeFill.style.strokeDashoffset = String(1 - Math.min(gauge.c, 1));
    gaugeEl.dataset.dir = gauge.dir;
    gaugeEl.classList.toggle('show', gauge.c > 0.01);
    gaugeEl.classList.toggle('ready', gauge.c >= 1);
    if (hasTarget(gauge.dir)) gaugeLabel.textContent = pages[current + gauge.dir].dataset.label;
  }

  function gaugeLoop(now) {
    const dt = Math.min(0.05, (now - gauge.last) / 1000);
    gauge.last = now;
    if (now - gauge.lastInput > HOLD_MS && touchY === null) {
      gauge.c = Math.max(0, gauge.c - DRAIN_PER_S * dt);
    }
    renderGauge();
    gauge.raf = gauge.c > 0 ? requestAnimationFrame(gaugeLoop) : 0;
  }

  function wakeGauge() {
    if (gauge.raf) return;
    gauge.last = performance.now();
    gauge.raf = requestAnimationFrame(gaugeLoop);
  }

  function resetGauge() {
    gauge.c = 0;
    renderGauge();
  }

  function fireGauge() {
    const dir = gauge.dir;
    gaugeEl.classList.remove('fire');
    void gaugeEl.offsetWidth; // restart the flash
    gaugeEl.classList.add('fire');
    clearTimeout(gauge.fireT);
    gauge.fireT = setTimeout(() => gaugeEl.classList.remove('fire'), 520);
    resetGauge();
    step(dir);
  }

  // wheel: accumulate distance; scrolling the other way eats into the charge first
  function chargeBy(dir, amount) {
    if (dir === gauge.dir) {
      gauge.c += amount;
    } else {
      gauge.c -= amount;
      if (gauge.c < 0) {
        gauge.dir = dir;
        gauge.c = -gauge.c;
      }
    }
    if (!hasTarget(gauge.dir)) gauge.c = 0;
    gauge.lastInput = performance.now();
    if (gauge.c >= 1) fireGauge();
    else {
      renderGauge();
      wakeGauge();
    }
  }

  window.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
      if (Math.abs(px) < 1) return;
      const dir = px > 0 ? 1 : -1;

      // an inner scroller scrolls first; the gauge only charges at its edge
      const scroller = scrollerOf(pages[current]);
      if (!locked && canScroll(scroller, dir)) {
        scroller.scrollTop += px;
        return;
      }
      if (locked) return;
      chargeBy(dir, Math.abs(px) / WHEEL_PX);
    },
    { passive: false }
  );

  // touch: drag distance sets the charge; releasing a full gauge flips the page
  let touchY = null;
  let touchEdge = { up: true, down: true };
  window.addEventListener(
    'touchstart',
    (e) => {
      touchY = e.touches[0].clientY;
      const scroller = scrollerOf(pages[current]);
      touchEdge = { up: !canScroll(scroller, -1), down: !canScroll(scroller, 1) };
    },
    { passive: true }
  );
  window.addEventListener(
    'touchmove',
    (e) => {
      if (touchY === null) return;
      const scroller = scrollerOf(pages[current]);
      const native = scroller && scroller.contains(e.target) && (canScroll(scroller, 1) || canScroll(scroller, -1));
      if (!native) e.preventDefault();

      const dy = touchY - e.touches[0].clientY;
      const dir = dy > 0 ? 1 : -1;
      const atEdge = dir > 0 ? touchEdge.down : touchEdge.up;
      gauge.dir = dir;
      gauge.c = !locked && atEdge && hasTarget(dir) ? Math.min(1, Math.abs(dy) / (window.innerHeight * TOUCH_FRAC)) : 0;
      gauge.lastInput = performance.now();
      renderGauge();
    },
    { passive: false }
  );
  window.addEventListener('touchend', () => {
    if (touchY === null) return;
    touchY = null;
    if (gauge.c >= 1) fireGauge();
    else wakeGauge();
  });

  // keyboard
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    const map = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 };
    if (e.key in map) {
      e.preventDefault();
      const dir = map[e.key];
      const scroller = scrollerOf(pages[current]);
      if (canScroll(scroller, dir)) {
        scroller.scrollBy({ top: dir * scroller.clientHeight * 0.6, behavior: reduceMotion ? 'auto' : 'smooth' });
      } else {
        step(dir);
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      go(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      go(pages.length - 1);
    }
  });

  // in-page anchors map to pages
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const idx = pages.findIndex((p) => `#${p.id}` === a.getAttribute('href'));
    if (idx === -1) return;
    e.preventDefault();
    go(idx);
  });

  /* ───────── Right rail ───────── */
  const rail = $('.rail');
  const railItems = pages.map((page, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rail__item';
    btn.setAttribute('aria-label', `${page.dataset.label} 페이지로 이동`);
    btn.innerHTML = `<span class="rail__label">${page.dataset.label}</span><span class="rail__bar"></span>`;
    btn.addEventListener('click', () => go(i));
    rail.appendChild(btn);
    return btn;
  });
  const railCount = document.createElement('p');
  railCount.className = 'rail__count';
  rail.appendChild(railCount);

  function updateRail() {
    railItems.forEach((btn, i) => {
      btn.classList.toggle('active', i === current);
      if (i === current) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    const pad = (n) => String(n).padStart(2, '0');
    railCount.innerHTML = `<b>${pad(current + 1)}</b> / ${pad(pages.length)}`;
  }

  /* ───────── Star field → nebula along the timeline axis ───────── */
  const canvas = $('#stars');
  const ctx = canvas.getContext('2d');
  const tlLine = $('.tl__line');
  let stars = [];
  let clouds = [];
  let W = 0;
  let H = 0;
  const mouse = { x: -9999, y: -9999 };
  const view = { x: 0, y: 0, tx: 0, ty: 0 }; // eased parallax offset
  const axis = { x0: 0, y0: 0, x1: 0, y1: 0, horizontal: true };
  const LINK = 120;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = Math.round(Math.min(180, (W * H) / 8000));
    stars = Array.from({ length: count }, () => {
      const z = Math.random(); // depth: 0 far … 1 near
      const halo = Math.random() < 0.3;
      return {
        x: Math.random() * W,
        y: Math.random() * H,
        z,
        r: 0.4 + z * 1.2,
        vx: (Math.random() - 0.5) * 0.12 * (0.4 + z),
        vy: (Math.random() - 0.5) * 0.12 * (0.4 + z),
        tw: Math.random() * Math.PI * 2, // twinkle phase
        ts: 0.6 + Math.random() * 1.6, // twinkle speed
        // nebula target: u = position along the axis, v = offset across it
        gathers: Math.random() < 0.8,
        delay: Math.random() * 0.45,
        u: Math.random() * 1.1 - 0.05,
        v: gauss() * (halo ? 1 : 0.32),
        flow: 0.01 + Math.random() * 0.03,
      };
    });

    // soft gas clouds strung along the axis
    clouds = Array.from({ length: 10 }, (_, i) => ({
      u: (i + 0.2 + Math.random() * 0.6) / 10,
      v: gauss() * 0.3,
      r: 120 + Math.random() * 180,
      a: 0.5 + Math.random() * 0.5,
      ph: Math.random() * Math.PI * 2,
    }));
  }

  function measureAxis() {
    const r = tlLine.getBoundingClientRect();
    axis.horizontal = r.width >= r.height;
    axis.x0 = r.left;
    axis.x1 = r.right;
    axis.y0 = r.top;
    axis.y1 = r.bottom;
    if (!axis.horizontal) {
      // the vertical axis can run past the screen; the nebula spans the full viewport height
      axis.y0 = 0;
      axis.y1 = H;
    }
  }

  // map (u along, v across) → screen point on the current axis
  function axisPoint(u, v, spread) {
    if (axis.horizontal) {
      const y = (axis.y0 + axis.y1) / 2;
      return [axis.x0 + u * (axis.x1 - axis.x0), y + v * spread];
    }
    const x = (axis.x0 + axis.x1) / 2;
    return [x + v * spread, axis.y0 + u * (axis.y1 - axis.y0)];
  }

  function drawStars(time = 0) {
    const t = time / 1000;
    if (!reduceMotion) {
      nebula.value += (nebula.target - nebula.value) * 0.035;
      nebula.pulse *= 0.96;
    }
    const g = nebula.value;
    const spread = Math.min(130, (axis.horizontal ? H : W) * 0.14);
    ctx.clearRect(0, 0, W, H);

    view.x += (view.tx - view.x) * 0.05;
    view.y += (view.ty - view.y) * 0.05;

    if (g > 0.01) measureAxis();

    // nebula gas
    if (g > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const c of clouds) {
        const [cx, cy] = axisPoint(c.u, c.v, spread);
        ctx.save();
        ctx.translate(cx + Math.sin(t * 0.2 + c.ph) * 16, cy + Math.cos(t * 0.15 + c.ph) * 12);
        if (axis.horizontal) ctx.scale(1.4, 0.5);
        else ctx.scale(0.5, 1.4);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, c.r);
        const a = c.a * g;
        grad.addColorStop(0, `rgba(255, 255, 255, ${0.06 * a})`);
        grad.addColorStop(0.5, `rgba(255, 255, 255, ${0.02 * a})`);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, c.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // positions: free drift blended toward the nebula
    for (const s of stars) {
      if (!reduceMotion) {
        s.x += s.vx;
        s.y += s.vy;
        if (s.x < -20) s.x = W + 20;
        if (s.x > W + 20) s.x = -20;
        if (s.y < -20) s.y = H + 20;
        if (s.y > H + 20) s.y = -20;
        // drift along the axis; a page change sends a quick rush through the stream
        s.u += (s.flow + nebula.pulse * nebula.dir * 0.6) / 60;
        if (s.u > 1.05) s.u -= 1.1;
        if (s.u < -0.05) s.u += 1.1;
      }
      const fx = s.x + view.x * (8 + s.z * 22);
      const fy = s.y + view.y * (8 + s.z * 22);

      s.k = s.gathers && g > 0 ? easeInOut(clamp01((g - s.delay) / (1 - s.delay))) : 0;
      if (s.k > 0) {
        const [tx, ty] = axisPoint(s.u, s.v, spread);
        s.px = fx + (tx + view.x * 6 - fx) * s.k;
        s.py = fy + (ty + view.y * 6 - fy) * s.k;
      } else {
        s.px = fx;
        s.py = fy;
      }
    }

    // faint constellation lines (thinned out once condensed so the nebula stays soft)
    ctx.lineWidth = 0.6;
    for (let i = 0; i < stars.length; i++) {
      const a = stars[i];
      if (a.z < 0.45) continue;
      for (let j = i + 1; j < stars.length; j++) {
        const b = stars[j];
        if (b.z < 0.45) continue;
        const d = Math.hypot(a.px - b.px, a.py - b.py);
        if (d < LINK) {
          const fade = 1 - 0.85 * Math.max(a.k, b.k);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - d / LINK) * 0.08 * fade})`;
          ctx.beginPath();
          ctx.moveTo(a.px, a.py);
          ctx.lineTo(b.px, b.py);
          ctx.stroke();
        }
      }
    }

    for (const s of stars) {
      const md = Math.hypot(s.px - mouse.x, s.py - mouse.y);
      const near = md < LINK * 1.3;

      if (near) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - md / (LINK * 1.3)) * 0.22})`;
        ctx.beginPath();
        ctx.moveTo(s.px, s.py);
        ctx.lineTo(mouse.x, mouse.y);
        ctx.stroke();
      }

      const twinkle = reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(t * s.ts + s.tw);
      const alpha = (0.25 + s.z * 0.6) * twinkle + (near ? 0.3 : 0) + s.k * 0.2;
      const radius = s.r * (1 + s.k * 0.25);

      if (s.k > 0.6 && s.z > 0.7) {
        // bright core stars get a soft halo inside the nebula
        ctx.fillStyle = `rgba(255, 255, 255, ${0.06 * s.k * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.px, s.py, radius * 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(alpha, 1)})`;
      ctx.beginPath();
      ctx.arc(s.px, s.py, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    drawComets(performance.now());

    if (!reduceMotion) requestAnimationFrame(drawStars);
  }

  /* ───────── Comets: stars fly in and ignite each generation's president ───────── */
  // shared with css (.gens --m-*) so the name lights up as the stars arrive
  const M_START = 0.3;
  const M_GAP = 0.35;
  const M_FLY = 0.6;
  const gensEl = $('.gens');
  const gens = $$('.gen');
  let comets = [];
  let flashes = [];

  gensEl.style.setProperty('--m-start', `${M_START}s`);
  gensEl.style.setProperty('--m-gap', `${M_GAP}s`);
  gensEl.style.setProperty('--m-fly', `${M_FLY}s`);
  gensEl.style.setProperty('--g', gens.length);
  gens.forEach((gen, c) => {
    gen.style.setProperty('--c', c);
    gen.querySelectorAll('.gen__members li').forEach((li, j) => li.style.setProperty('--j', j));
  });

  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  function clearComets() {
    comets = [];
    flashes = [];
  }

  function launchComets() {
    clearComets();
    if (reduceMotion) return;
    const now = performance.now();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    gens.forEach((gen, c) => {
      const target = gen.querySelector('.gen__name');
      // one star per generation, launched from a real background star when there is one;
      // it lands exactly when the css lights the name (--lead-at)
      const s = stars.length ? stars[(Math.random() * stars.length) | 0] : null;
      comets.push({
        target,
        sx: s ? s.px : Math.random() * vw,
        sy: s ? s.py : Math.random() * vh,
        t0: now + (M_START + c * M_GAP) * 1000,
        dur: M_FLY * 1000,
        bend: (Math.random() < 0.5 ? -1 : 1) * (0.2 + Math.random() * 0.2),
        size: 1.8,
        trail: [],
      });
    });
  }

  function drawComets(now) {
    if (!comets.length && !flashes.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let i = comets.length - 1; i >= 0; i--) {
      const c = comets[i];
      if (now < c.t0) continue;
      const p = (now - c.t0) / c.dur;
      const [tx, ty] = centerOf(c.target);
      if (p >= 1) {
        flashes.push({ target: c.target, t0: now, dur: 900, big: true });
        comets.splice(i, 1);
        continue;
      }
      // curved flight: quadratic bezier with a sideways control point, accelerating in
      const e = p * p * (3 - 2 * p);
      const dx = tx - c.sx;
      const dy = ty - c.sy;
      const cx = (c.sx + tx) / 2 - dy * c.bend;
      const cy = (c.sy + ty) / 2 + dx * c.bend;
      const x = (1 - e) * (1 - e) * c.sx + 2 * (1 - e) * e * cx + e * e * tx;
      const y = (1 - e) * (1 - e) * c.sy + 2 * (1 - e) * e * cy + e * e * ty;

      c.trail.push([x, y]);
      if (c.trail.length > 22) c.trail.shift();
      for (let k = 1; k < c.trail.length; k++) {
        const a = k / c.trail.length;
        ctx.strokeStyle = `rgba(255, 255, 255, ${a * 0.55})`;
        ctx.lineWidth = c.size * a * 1.6;
        ctx.beginPath();
        ctx.moveTo(c.trail[k - 1][0], c.trail[k - 1][1]);
        ctx.lineTo(c.trail[k][0], c.trail[k][1]);
        ctx.stroke();
      }
      const glow = ctx.createRadialGradient(x, y, 0, x, y, c.size * 6);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
      glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, c.size * 6, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = flashes.length - 1; i >= 0; i--) {
      const f = flashes[i];
      if (now < f.t0) continue;
      const q = (now - f.t0) / f.dur;
      if (q >= 1) {
        flashes.splice(i, 1);
        continue;
      }
      const [x, y] = f.big ? centerOf(f.target) : [f.x, f.y];
      const fade = (1 - q) * (1 - q);
      const r = f.big ? 24 + q * 60 : 6 + q * 22;

      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255, 255, 255, ${0.3 * fade})`);
      g.addColorStop(0.4, `rgba(255, 255, 255, ${0.08 * fade})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();

    }
    ctx.restore();
  }

  /* ───────── Project: Red vs Blue demo ───────── */
  // The red terminal types an attack, a packet crosses the topology, the stage that
  // catches it lights up, the alert reaches Wazuh and lands in the Blue Team feed.
  const opsEl = $('.ops');
  const ofx = opsEl.querySelector('.ops__fx');
  const octx = ofx.getContext('2d');
  const O = {};
  $$('[data-ops]').forEach((el) => (O[el.dataset.ops] = el));
  const termEl = O.term.querySelector('.term');
  const feedEl = O.soc.querySelector('.soc__feed');
  const capNow = $('.ops__now');
  const capResult = $('.ops__result');
  const statEls = {};
  O.soc.querySelectorAll('[data-src]').forEach((el) => (statEls[el.dataset.src] = el.querySelector('b')));

  // stage: where the packet is caught — fw (blocked), ids (network detection), host (Wazuh agent)
  const SCENARIOS = [
    {
      title: '포트 스캔',
      desc: '서버에서 열려 있는 서비스를 찾습니다.',
      result: 'Suricata가 네트워크에서 스캔 패턴을 탐지했습니다.',
      cmd: 'nmap -sS -T4 10.0.1.0/24',
      out: ['Starting Nmap 7.94 ( https://nmap.org )', 'Nmap scan report for web-01 (10.0.1.10)', '<ok>22/tcp  open  ssh</ok>', '<ok>80/tcp  open  http</ok>'],
      stage: 'ids',
      host: 'web',
      alert: { src: 'Suricata', sev: 'medium', msg: 'ET SCAN — Nmap SYN 스캔 탐지' },
    },
    {
      title: '원격 데스크톱 접속 시도',
      desc: '외부에 막아 둔 3389 포트로 접속을 시도합니다.',
      result: 'OPNsense 방화벽이 접속을 차단했습니다.',
      cmd: 'nc -zv 10.0.1.20 3389',
      out: ['nc: connect to 10.0.1.20 port 3389 (tcp) failed: Connection timed out'],
      stage: 'fw',
      host: 'db',
      alert: { src: 'OPNsense', sev: 'low', msg: '차단 · 3389/tcp → db-01' },
    },
    {
      title: 'SSH 무차별 대입',
      desc: '비밀번호 목록으로 SSH 로그인을 반복 시도합니다.',
      result: 'web-01의 Wazuh 에이전트가 반복된 로그인 실패를 탐지했습니다.',
      cmd: 'hydra -l root -P rockyou.txt ssh://10.0.1.10',
      out: ['[DATA] attacking ssh://10.0.1.10:22/', '<warn>[STATUS] 412.00 tries/min</warn>'],
      stage: 'host',
      host: 'web',
      alert: { src: 'Wazuh', sev: 'high', msg: 'sshd 무차별 대입 시도 · web-01' },
    },
    {
      title: 'SQL 인젝션',
      desc: '웹 요청에 SQL 구문을 끼워 넣어 데이터베이스를 노립니다.',
      result: 'Suricata가 요청 속 SQL 공격 패턴을 탐지했습니다.',
      cmd: "sqlmap -u 'http://10.0.1.10/item?id=1' --batch",
      out: ['[INFO] testing connection to the target URL', "<warn>[INFO] GET parameter 'id' appears to be injectable</warn>"],
      stage: 'ids',
      host: 'web',
      alert: { src: 'Suricata', sev: 'high', msg: 'SQL Injection 시도 (UNION SELECT)' },
    },
    {
      title: '웹셸 업로드',
      desc: '업로드 기능을 악용해 서버에 악성 스크립트를 올립니다.',
      result: 'Wazuh가 웹 디렉터리에 새로 생긴 파일을 탐지했습니다.',
      cmd: 'curl -F file=@shell.php http://10.0.1.10/upload',
      out: ['<ok>{"status":"uploaded"}</ok>'],
      stage: 'host',
      host: 'web',
      alert: { src: 'Wazuh', sev: 'critical', msg: '파일 무결성 · /var/www/html/shell.php 생성' },
    },
    {
      title: 'SSH 접속 시도',
      desc: '다른 서버(dev-01)에 관리자 계정으로 접속을 시도합니다.',
      result: 'Wazuh가 dev-01의 인증 실패 기록을 탐지했습니다.',
      cmd: 'ssh admin@10.0.1.30',
      out: ['admin@10.0.1.30: Permission denied (publickey).'],
      stage: 'host',
      host: 'dev',
      alert: { src: 'Wazuh', sev: 'medium', msg: 'SSH 인증 실패 · dev-01' },
    },
  ];

  const ops = { run: 0, running: false, raf: 0, t0: 0, geo: null, packets: [], bursts: [], lines: [], stats: {} };
  const PACKET = {
    attack: { core: '255, 255, 255', speed: 0.42 },
    alert: { core: '200, 200, 205', speed: 0.5 },
    report: { core: '255, 255, 255', speed: 0.5 },
  };

  // position inside .ops from offsets (immune to the page's enter transform)
  function opsBox(el) {
    let x = 0;
    let y = 0;
    for (let n = el; n && n !== opsEl; n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    return { x: x + w / 2, y: y + h / 2, l: x, r: x + w, t: y, b: y + h };
  }

  function opsLayout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = opsEl.clientWidth;
    const h = opsEl.clientHeight;
    ofx.width = w * dpr;
    ofx.height = h * dpr;
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const b = {};
    ['term', 'topo', 'fw', 'ids', 'vpc', 'web', 'db', 'dev', 'wazuh', 'soc'].forEach((k) => (b[k] = opsBox(O[k])));
    const side = b.term.r < b.topo.l; // desktop: windows beside the topology
    const start = side ? { x: b.term.r, y: b.fw.y } : { x: b.fw.x, y: b.term.b };
    const mid = (b.ids.b + b.vpc.t) / 2;
    const busX = side ? (b.topo.r + b.soc.l) / 2 : b.topo.r - 6;

    const attack = {
      fw: () => [start, b.fw],
      ids: () => [start, b.fw, b.ids],
      host: (h) => [start, b.fw, b.ids, { x: b.ids.x, y: mid }, { x: b[h].x, y: mid }, b[h]],
    };
    const alert = {
      fw: () => [b.fw, { x: busX, y: b.fw.y }, { x: busX, y: b.wazuh.y }, { x: Math.min(busX, b.wazuh.r), y: b.wazuh.y }],
      ids: () => [b.ids, { x: busX, y: b.ids.y }, { x: busX, y: b.wazuh.y }, { x: Math.min(busX, b.wazuh.r), y: b.wazuh.y }],
      host: (h) => [b[h], { x: b[h].x, y: b.wazuh.y }],
    };
    const report = side
      ? [{ x: b.wazuh.r, y: b.wazuh.y }, { x: b.soc.l, y: b.wazuh.y }]
      : [{ x: b.wazuh.x, y: b.wazuh.b }, { x: b.wazuh.x, y: b.soc.t }];

    ops.geo = {
      w,
      h,
      attack,
      alert,
      report,
      wires: [
        { pts: attack.host('web'), color: '255, 255, 255', a: 0.2 },
        { pts: attack.host('db'), color: '255, 255, 255', a: 0.2 },
        { pts: attack.host('dev'), color: '255, 255, 255', a: 0.2 },
        { pts: alert.fw(), color: '255, 255, 255', a: 0.12 },
        { pts: alert.ids(), color: '255, 255, 255', a: 0.12 },
        { pts: alert.host('web'), color: '255, 255, 255', a: 0.12 },
        { pts: alert.host('db'), color: '255, 255, 255', a: 0.12 },
        { pts: alert.host('dev'), color: '255, 255, 255', a: 0.12 },
        { pts: report, color: '255, 255, 255', a: 0.2 },
      ],
    };
  }

  function polyLen(pts) {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return len;
  }

  function polyAt(pts, t) {
    let left = clamp01(t) * polyLen(pts);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (left <= seg || i === pts.length - 1) {
        const k = seg ? Math.min(1, left / seg) : 1;
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
      left -= seg;
    }
    return pts[pts.length - 1];
  }

  function strokePoly(pts, progress, style) {
    if (progress <= 0) return;
    octx.strokeStyle = style;
    octx.lineWidth = 1;
    octx.beginPath();
    octx.moveTo(pts[0].x, pts[0].y);
    const total = polyLen(pts) * progress;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const seg = Math.hypot(b.x - a.x, b.y - a.y);
      if (acc + seg >= total) {
        const k = seg ? (total - acc) / seg : 1;
        octx.lineTo(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
        break;
      }
      octx.lineTo(b.x, b.y);
      acc += seg;
    }
    octx.stroke();
  }

  function hit(el, ms = 560) {
    el.classList.add('hit');
    clearTimeout(el.hitTimer);
    el.hitTimer = setTimeout(() => el.classList.remove('hit'), ms);
  }

  // a packet resolves when it arrives (or when the demo stops)
  function send(kind, pts) {
    return new Promise((resolve) => {
      const dur = Math.max(380, polyLen(pts) / PACKET[kind].speed);
      ops.packets.push({ kind, pts, t0: performance.now(), dur, resolve });
    });
  }

  function opsFrame(now) {
    const g = ops.geo;
    if (!g) return;
    const t = now - ops.t0;
    octx.clearRect(0, 0, g.w, g.h);

    // wires draw in after the panels land
    const wire = reduceMotion ? 1 : easeInOut(clamp01((t - 900) / 1200));
    g.wires.forEach((w) => strokePoly(w.pts, wire, `rgba(${w.color}, ${w.a})`));

    octx.save();
    octx.globalCompositeOperation = 'lighter';
    for (let i = ops.packets.length - 1; i >= 0; i--) {
      const p = ops.packets[i];
      const q = (now - p.t0) / p.dur;
      if (q >= 1) {
        ops.packets.splice(i, 1);
        p.resolve(true);
        continue;
      }
      const c = PACKET[p.kind];
      const span = 36 / polyLen(p.pts); // ~36px tail
      for (let k = 6; k >= 0; k--) {
        const pt = polyAt(p.pts, q - (k / 6) * span);
        octx.fillStyle = `rgba(${c.core}, ${(1 - k / 7) * 0.8})`;
        octx.beginPath();
        octx.arc(pt.x, pt.y, 2.4 * (1 - k / 9), 0, Math.PI * 2);
        octx.fill();
      }
    }
    for (let i = ops.bursts.length - 1; i >= 0; i--) {
      const b = ops.bursts[i];
      const q = (now - b.t0) / 650;
      if (q >= 1) {
        ops.bursts.splice(i, 1);
        continue;
      }
      octx.strokeStyle = `rgba(${b.color}, ${(1 - q) * 0.75})`;
      octx.lineWidth = 1.2;
      octx.beginPath();
      octx.arc(b.x, b.y, 10 + q * 38, 0, Math.PI * 2);
      octx.stroke();
    }
    octx.restore();

    if (ops.running) ops.raf = requestAnimationFrame(opsFrame);
  }

  /* terminal */
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const PROMPT = '<span class="t-user">red@kali</span>:<span class="t-path">~</span>$ ';
  const MAX_LINES = 14;

  function renderTerm(cursor) {
    termEl.innerHTML =
      ops.lines.slice(-MAX_LINES).map((l) => `<span class="t-line">${l}</span>`).join('') +
      (cursor ? '' : `<span class="t-line">${PROMPT}<span class="t-cur"></span></span>`);
  }

  function outLine(s) {
    // <ok>/<warn> markers become colored spans; everything else is escaped
    return esc(s)
      .replace(/&lt;ok&gt;(.*?)&lt;\/ok&gt;/g, '<span class="t-ok">$1</span>')
      .replace(/&lt;warn&gt;(.*?)&lt;\/warn&gt;/g, '<span class="t-warn">$1</span>');
  }

  /* feed */
  function pushAlert(a) {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const li = document.createElement('li');
    li.innerHTML =
      `<span class="soc__time">${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}</span>` +
      `<span class="soc__src">${a.src}</span>` +
      `<span class="soc__sev soc__sev--${a.sev}">${a.sev.toUpperCase()}</span>` +
      `<span class="soc__msg">${esc(a.msg)}</span>`;
    feedEl.prepend(li);
    while (feedEl.children.length > 8) feedEl.lastElementChild.remove();

    ops.stats[a.src] = (ops.stats[a.src] || 0) + 1;
    const el = statEls[a.src];
    el.textContent = ops.stats[a.src];
    el.classList.add('bump');
    setTimeout(() => el.classList.remove('bump'), 600);
  }

  /* caption */
  function setCaption(sc, i) {
    capNow.classList.add('swap');
    capResult.classList.remove('show');
    setTimeout(() => {
      capNow.querySelector('.ops__step').textContent = `${String(i + 1).padStart(2, '0')} / ${String(SCENARIOS.length).padStart(2, '0')}`;
      capNow.querySelector('.ops__title').textContent = sc.title;
      capNow.querySelector('.ops__desc').textContent = sc.desc;
      capNow.classList.remove('swap');
    }, reduceMotion ? 0 : 250);
  }

  function showResult(sc) {
    capResult.textContent = `→ ${sc.result}`;
    capResult.classList.add('show');
  }

  /* scenario loop */
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  async function playScenario(sc, i, token) {
    const live = () => token === ops.run;
    setCaption(sc, i);

    // type the command
    let typed = '';
    for (const ch of sc.cmd) {
      typed += ch;
      termEl.innerHTML =
        ops.lines.slice(-(MAX_LINES - 1)).map((l) => `<span class="t-line">${l}</span>`).join('') +
        `<span class="t-line">${PROMPT}<span class="t-cmd">${esc(typed)}</span><span class="t-cur"></span></span>`;
      await pause(24 + Math.random() * 30);
      if (!live()) return;
    }
    ops.lines.push(`${PROMPT}<span class="t-cmd">${esc(sc.cmd)}</span>`);
    renderTerm(true);
    await pause(220);
    if (!live()) return;

    // fire: the packet flies while the tool prints its output
    hit(O.term, 400);
    const flight = send('attack', sc.stage === 'host' ? ops.geo.attack.host(sc.host) : ops.geo.attack[sc.stage]());
    for (const line of sc.out) {
      await pause(260);
      if (!live()) return;
      ops.lines.push(outLine(line));
      renderTerm(true);
    }
    await flight;
    if (!live()) return;

    // caught
    const catcher = sc.stage === 'host' ? O[sc.host] : O[sc.stage];
    const at = sc.stage === 'host' ? opsBox(O[sc.host]) : opsBox(catcher);
    hit(catcher);
    showResult(sc);
    ops.bursts.push({ x: at.x, y: at.y, t0: performance.now(), color: '255, 255, 255' });
    renderTerm(false);

    await send('alert', sc.stage === 'host' ? ops.geo.alert.host(sc.host) : ops.geo.alert[sc.stage]());
    if (!live()) return;
    hit(O.wazuh);
    await send('report', ops.geo.report);
    if (!live()) return;
    pushAlert(sc.alert);
  }

  async function opsLoop(token) {
    await pause(2100); // let the panels and wires settle
    for (let i = 0; token === ops.run; i = (i + 1) % SCENARIOS.length) {
      await playScenario(SCENARIOS[i], i, token);
      await pause(900);
    }
  }

  function opsReset() {
    ops.lines = [];
    ops.stats = {};
    feedEl.innerHTML = '';
    capResult.classList.remove('show');
    Object.values(statEls).forEach((el) => (el.textContent = '0'));
    renderTerm(false);
  }

  function opsStart() {
    opsStop();
    opsLayout();
    opsReset();
    ops.t0 = performance.now();
    if (reduceMotion) {
      // static snapshot: a few finished rounds
      SCENARIOS.slice(0, 4).forEach((sc) => {
        ops.lines.push(`${PROMPT}<span class="t-cmd">${esc(sc.cmd)}</span>`, ...sc.out.map(outLine));
        pushAlert(sc.alert);
      });
      setCaption(SCENARIOS[3], 3);
      showResult(SCENARIOS[3]);
      renderTerm(false);
      opsFrame(ops.t0);
      return;
    }
    ops.running = true;
    ops.raf = requestAnimationFrame(opsFrame);
    opsLoop(ops.run);
  }

  function opsStop() {
    ops.run += 1; // cancels the running scenario loop
    ops.running = false;
    cancelAnimationFrame(ops.raf);
    ops.packets.forEach((p) => p.resolve(false));
    ops.packets = [];
    ops.bursts = [];
  }

  /* ───────── Pointer parallax ───────── */
  const center = $('.center');

  function onPointerMove(e) {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (reduceMotion) return;
    const nx = e.clientX / W - 0.5;
    const ny = e.clientY / H - 0.5;
    view.tx = -nx;
    view.ty = -ny;
    center.style.transform = `translate3d(${nx * -10}px, ${ny * -8}px, 0)`;
  }

  /* ───────── Mobile nav ───────── */
  const toggle = $('.gnav__toggle');
  const nav = $('#nav');

  function setNav(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '메뉴 닫기' : '메뉴 열기');
    nav.classList.toggle('open', open);
  }
  toggle.addEventListener('click', () => setNav(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) setNav(false);
  });

  /* ───────── Timeline: reveal order follows the list, so new rows need no extra markup ───────── */
  const tlRows = $$('.tl__list > li');
  $('.tl').style.setProperty('--n', tlRows.length);
  tlRows.forEach((li, i) => li.style.setProperty('--i', i));

  /* ───────── Init ───────── */
  const startIdx = Math.max(0, pages.findIndex((p) => `#${p.id}` === location.hash));
  go(startIdx);
  locked = false;
  nebula.value = nebula.target;
  nebula.pulse = 0;

  buildFrame();
  resizeCanvas();
  measureAxis();
  drawStars();

  window.addEventListener('resize', () => {
    buildFrame();
    if (ops.geo) {
      opsLayout();
      if (reduceMotion) opsFrame(performance.now());
    }
    resizeCanvas();
    measureAxis();
    if (reduceMotion) drawStars();
  });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerleave', () => {
    mouse.x = mouse.y = -9999;
  });

  // start the reveal once fonts are in (or after a short cap) so the title doesn't reflow mid-animation
  const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, new Promise((r) => setTimeout(r, 800))]).then(() => {
    document.body.classList.add('is-ready');
  });
})();
