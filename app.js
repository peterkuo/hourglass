'use strict';

(() => {
  // --- Exact Double-Wall Borosilicate Profile & Volume-Conserving Sand Engine ---
  const H_GLASS = 0.95;
  const H_INNER = 0.925;
  const CONE_TIP_C2 = 0.00018;
  const CONE_TIP_C = Math.sqrt(CONE_TIP_C2);
  const STEADY_CRATER_SLOPE = 0.50;
  const STEADY_CONE_SLOPE = 0.62;
  const DEFAULT_DURATION_SEC = 180;
  const VALID_DURATIONS = [60, 180, 300, 900, 1800];
  const OPENING_ELAPSED_FRAC = 0.12;
  const FLIP_DURATION_MS = 550;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function rOuterAt(y) {
    const ay = Math.abs(y);
    const y2 = y * y;
    const u = clamp((ay - 0.54) / 0.41, 0, 1);
    const tap = u * u * (3 - 2 * u);
    return 0.084 + 0.426 * (1 - Math.exp(-y2 / 0.064)) - 0.148 * tap * tap;
  }

  function rInnerAt(y) {
    const ay = Math.abs(y);
    if (ay >= H_INNER) return 0;
    const y2 = y * y;
    const wall = 0.025 + 0.033 * Math.exp(-y2 / 0.020);
    const dome = ay > 0.855 ? Math.sqrt(Math.max(0, 1 - Math.pow((ay - 0.855) / 0.070, 2))) : 1;
    return Math.max(0, (rOuterAt(y) - wall) * dome);
  }

  // Precompute 320-slice quadrature grid for exact volume <-> surface level conversion
  const SLICE_COUNT = 320;
  const SLICE_DY = H_INNER / SLICE_COUNT;
  const sliceY = new Float64Array(SLICE_COUNT);
  const sliceR = new Float64Array(SLICE_COUNT);
  const sliceR2 = new Float64Array(SLICE_COUNT);

  let singleBulbVolume = 0;
  for (let i = 0; i < SLICE_COUNT; i++) {
    const y = (i + 0.5) * SLICE_DY;
    const r = rInnerAt(y);
    sliceY[i] = y;
    sliceR[i] = r;
    sliceR2[i] = r * r;
    singleBulbVolume += Math.PI * r * r * SLICE_DY;
  }
  const TOTAL_SAND_VOLUME = singleBulbVolume * 0.62;

  function computeTopVolume(levelTop, slopeTop = STEADY_CRATER_SLOPE) {
    const s = Math.max(1e-4, slopeTop);
    let vol = 0;
    for (let i = 0; i < SLICE_COUNT; i++) {
      const y = sliceY[i];
      const R = sliceR[i];
      if (levelTop + s * R <= y) continue;
      let rHole = (y - levelTop) / s;
      if (rHole <= 0) {
        vol += sliceR2[i];
      } else if (rHole < R) {
        vol += sliceR2[i] - rHole * rHole;
      }
    }
    return vol * Math.PI * SLICE_DY;
  }

  function computeBotVolume(levelBot, slopeBot = STEADY_CONE_SLOPE) {
    const s = Math.max(1e-4, slopeBot);
    let vol = 0;
    for (let i = 0; i < SLICE_COUNT; i++) {
      const y = -sliceY[i]; // [-H_INNER, 0]
      if (y >= levelBot) continue;
      const R = sliceR[i];
      const u = (levelBot - y) / s + CONE_TIP_C;
      const rSand2 = Math.max(0, u * u - CONE_TIP_C2);
      vol += rSand2 >= sliceR2[i] ? sliceR2[i] : rSand2;
    }
    return vol * Math.PI * SLICE_DY;
  }

  function solveTopLevel(targetVol, slopeTop = STEADY_CRATER_SLOPE) {
    if (targetVol <= 0) return -0.75;
    if (targetVol >= singleBulbVolume) return H_INNER + 0.05;
    let lo = -0.65;
    let hi = H_INNER + 0.05;
    for (let iter = 0; iter < 48; iter++) {
      const mid = 0.5 * (lo + hi);
      if (computeTopVolume(mid, slopeTop) < targetVol) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  function solveBotLevel(targetVol, slopeBot = STEADY_CONE_SLOPE) {
    if (targetVol <= 0) return -H_INNER - 0.05;
    if (targetVol >= singleBulbVolume) return 0.45;
    let lo = -H_INNER - 0.02;
    let hi = 0.45;
    for (let iter = 0; iter < 48; iter++) {
      const mid = 0.5 * (lo + hi);
      if (computeBotVolume(mid, slopeBot) < targetVol) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  function easeFlipQuint(t) {
    // Inertial 3D turn with subtle soft-settle cushion (zero bounce clipping)
    const u = clamp(t, 0, 1);
    if (u < 0.5) return 4 * u * u * u;
    const f = -2 * u + 2;
    return 1 - 0.5 * f * f * f;
  }

  function createHourglassEngine(options = {}) {
    const baseFlipMs = typeof options.baseFlipMs === 'number' ? options.baseFlipMs : FLIP_DURATION_MS;
    let durationSec = VALID_DURATIONS.includes(options.durationSec)
      ? options.durationSec
      : DEFAULT_DURATION_SEC;
    let topFrac = clamp(
      typeof options.initialTopFrac === 'number' ? options.initialTopFrac : (1 - OPENING_ELAPSED_FRAC),
      0,
      1
    );
    let nowRefMs = typeof options.nowMs === 'number' ? options.nowMs : 0;
    let anchorMs = nowRefMs;
    let anchorTopFrac = topFrac;

    // 3D rigid body rotation (multiples of PI at rest) & relative chamber tilt
    let bodyAngle = 0;
    let targetBodyAngle = 0;
    let flipStartAngle = 0;
    let flipStartMs = 0;
    let flipDurMs = FLIP_DURATION_MS;
    let mode = 'idle'; // 'idle' | 'dragging' | 'flipping' | 'returning'
    let dragOffsetAngle = 0;
    let slumpStartMs = nowRefMs - 2000;
    let justCompleted = false;

    function syncFlowTo(nowMs) {
      nowRefMs = nowMs;
      if (mode !== 'idle') return;
      if (anchorTopFrac <= 0) {
        topFrac = 0;
        return;
      }
      const elapsedSec = Math.max(0, (nowMs - anchorMs) * 0.001);
      const nextTop = Math.max(0, anchorTopFrac - elapsedSec / durationSec);
      if (topFrac > 0 && nextTop === 0) {
        justCompleted = true;
      }
      topFrac = nextTop;
    }

    function beginDrag(nowMs) {
      if (mode === 'flipping' || mode === 'returning') {
        // Settle current animated bodyAngle as drag origin
        update(nowMs);
        if (mode === 'flipping') {
          // Already swapped volumes at flip commit; keep targetBodyAngle as new upright reference
          dragOffsetAngle = bodyAngle - targetBodyAngle;
        } else {
          dragOffsetAngle = bodyAngle - targetBodyAngle;
        }
      } else {
        syncFlowTo(nowMs);
        dragOffsetAngle = 0;
      }
      anchorTopFrac = topFrac;
      anchorMs = nowMs;
      mode = 'dragging';
    }

    function updateDrag(deltaAngle, nowMs) {
      if (mode !== 'dragging') beginDrag(nowMs);
      nowRefMs = nowMs;
      dragOffsetAngle = clamp(deltaAngle, -Math.PI * 0.96, Math.PI * 0.96);
      bodyAngle = targetBodyAngle + dragOffsetAngle;
    }

    function endDrag(commitFlip, directionSign, nowMs) {
      nowRefMs = nowMs;
      if (mode !== 'dragging') return;
      if (commitFlip) {
        const dir = directionSign >= 0 ? 1 : -1;
        triggerFlip(dir, nowMs);
      } else {
        mode = 'returning';
        flipStartAngle = bodyAngle;
        flipStartMs = nowMs;
        flipDurMs = Math.max(180, Math.round(280 * (Math.abs(dragOffsetAngle) / (Math.PI * 0.5))));
      }
    }

    function triggerFlip(directionSign = 1, nowMs = nowRefMs, overrideNewTopFrac = null) {
      // First sample exact sand state up to this millisecond
      if (mode === 'idle') {
        syncFlowTo(nowMs);
      } else {
        update(nowMs);
      }
      nowRefMs = nowMs;
      const dir = directionSign >= 0 ? 1 : -1;

      // Exact sand conservation across mid-flow or repeated rapid flips:
      // If a previous flip was >90 deg away from completion (|bodyAngle - targetBodyAngle| > PI/2),
      // its swap had just happened; flipping again reverses chambers back!
      topFrac = overrideNewTopFrac !== null
        ? clamp(overrideNewTopFrac, 0, 1)
        : clamp(1 - topFrac, 0, 1);
      anchorTopFrac = topFrac;
      anchorMs = nowMs;
      justCompleted = false;

      flipStartAngle = bodyAngle;
      targetBodyAngle += dir * Math.PI;
      flipStartMs = nowMs;
      const remainingArc = Math.abs(targetBodyAngle - flipStartAngle) / Math.PI;
      flipDurMs = clamp(Math.round(baseFlipMs * Math.max(0.58, Math.min(1.12, remainingArc))), 260, 620);
      mode = 'flipping';
    }

    function setDuration(newDurationSec, nowMs = nowRefMs, withFlip = true) {
      if (!VALID_DURATIONS.includes(newDurationSec)) return;
      syncFlowTo(nowMs);
      durationSec = newDurationSec;
      if (withFlip) {
        triggerFlip(1, nowMs, 1.0);
      } else {
        anchorTopFrac = topFrac;
        anchorMs = nowMs;
      }
    }

    function setTopFractionDirect(frac, nowMs = nowRefMs) {
      topFrac = clamp(frac, 0, 1);
      anchorTopFrac = topFrac;
      anchorMs = nowMs;
      nowRefMs = nowMs;
      bodyAngle = targetBodyAngle;
      mode = 'idle';
      justCompleted = false;
    }

    function update(nowMs) {
      nowRefMs = nowMs;
      if (mode === 'flipping' || mode === 'returning') {
        const u = clamp((nowMs - flipStartMs) / Math.max(1, flipDurMs), 0, 1);
        const eased = easeFlipQuint(u);
        bodyAngle = flipStartAngle + (targetBodyAngle - flipStartAngle) * eased;
        if (u >= 1) {
          bodyAngle = targetBodyAngle;
          const wasFlip = mode === 'flipping';
          mode = 'idle';
          anchorTopFrac = topFrac;
          anchorMs = nowMs;
          if (wasFlip) slumpStartMs = nowMs;
        }
      } else if (mode === 'idle') {
        syncFlowTo(nowMs);
      }

      const relTilt = bodyAngle - targetBodyAngle; // [-PI, PI], 0 when upright at rest
      const uprightFactor = clamp(1 - Math.abs(relTilt) / 0.42, 0, 1);
      const slumpAge = Math.max(0, (nowMs - slumpStartMs) * 0.001);
      const slumpReady = mode === 'idle' ? clamp(0.25 + slumpAge / 0.55, 0, 1) : 0.15;

      const topVolume = topFrac * TOTAL_SAND_VOLUME;
      const botVolume = (1 - topFrac) * TOTAL_SAND_VOLUME;

      // Crater deepens naturally once flow starts & stays conical down to empty
      const craterSlope = STEADY_CRATER_SLOPE * slumpReady * uprightFactor *
        clamp(0.45 + 0.85 * (1 - topFrac * 0.35), 0.35, 1.05);
      const coneSlope = STEADY_CONE_SLOPE * (0.45 + 0.55 * slumpReady) * (0.35 + 0.65 * uprightFactor);

      const topLevel = solveTopLevel(topVolume, craterSlope);
      const botLevel = solveBotLevel(botVolume, coneSlope);

      // Stream is active only when nearly upright and top chamber has sand
      const tailFade = clamp(topFrac / 0.008, 0, 1);
      const streamActive = (mode === 'idle' && topFrac > 0)
        ? uprightFactor * tailFade * clamp(slumpAge / 0.14 + 0.35, 0, 1)
        : 0;

      // Gravity-induced sand surface tilt while rotating
      const sandTiltY = clamp(-Math.sin(relTilt) * 0.52, -0.55, 0.55);

      const consumedComplete = justCompleted;
      justCompleted = false;

      return {
        durationSec,
        mode,
        topFrac,
        botFrac: 1 - topFrac,
        topVolume,
        botVolume,
        totalVolume: TOTAL_SAND_VOLUME,
        topLevel,
        botLevel,
        craterSlope,
        coneSlope,
        bodyAngle,
        relTilt,
        sandTiltZ: sandTiltY,
        streamActive,
        justCompleted: consumedComplete,
        isActive: mode !== 'idle' || topFrac > 0
      };
    }

    return {
      update,
      beginDrag,
      updateDrag,
      endDrag,
      triggerFlip,
      setDuration,
      setTopFractionDirect,
      getDurationSec: () => durationSec,
      getTopFrac: () => topFrac
    };
  }

  // Export deterministic core for Node automated verification (`tools/state-test.mjs`)
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      H_GLASS,
      H_INNER,
      TOTAL_SAND_VOLUME,
      SINGLE_BULB_VOLUME: singleBulbVolume,
      STEADY_CRATER_SLOPE,
      STEADY_CONE_SLOPE,
      rOuterAt,
      rInnerAt,
      computeTopVolume,
      computeBotVolume,
      solveTopLevel,
      solveBotLevel,
      createHourglassEngine
    };
  }
  if (typeof document === 'undefined') return;

  // ============================================================================
  // Browser Interactive Studio Application
  // ============================================================================
  const el = id => document.getElementById(id);
  const langStorageKey = 'hourglass.language';
  const soundStorageKey = 'hourglass.sound';
  const durationStorageKey = 'hourglass.duration';

  const stage = el('stage');
  let __swGLCache = null;
  let __swPaceId = 0;
  function __isSwGL() {
    if (__swGLCache !== null) return __swGLCache;
    try {
      const c = document.createElement('canvas');
      const g = c.getContext('webgl2') || c.getContext('webgl');
      if (!g) { __swGLCache = true; return true; }
      const dbg = g.getExtension('WEBGL_debug_renderer_info');
      const r = String((dbg && g.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || g.getParameter(g.RENDERER) || '');
      const lose = g.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      __swGLCache = /swiftshader|subzero|llvmpipe|software|basic render|warp/i.test(r);
    } catch { __swGLCache = false; }
    return __swGLCache;
  }
  function __scheduleNextTick(fn) {
    if (__isSwGL()) {
      if (!__swPaceId) {
        __swPaceId = setTimeout(() => {
          __swPaceId = 0;
          if (!document.hidden && document.visibilityState !== 'hidden' && !rafId) rafId = requestAnimationFrame(fn);
        }, 28);
      }
      return 0;
    }
    return requestAnimationFrame(fn);
  }
  const chrome = el('chrome');
  const language = el('language');
  const dialog = el('helpDialog');
  const toast = el('toast');
  const flipBtn = el('flipBtn');
  const soundBtn = el('soundBtn');
  const soundState = el('soundState');
  const soundWave1 = el('soundWave1');
  const soundWave2 = el('soundWave2');
  const soundSlash = el('soundSlash');
  const fullscreenBtn = el('fullscreenBtn');
  const fullscreenLabel = el('fullscreenLabel');
  const shareBtn = el('share');

  const DURATION_CONTROLS = [
    ['dur1', 60],
    ['dur3', 180],
    ['dur5', 300],
    ['dur15', 900],
    ['dur30', 1800]
  ].map(([id, sec]) => ({ id, sec, btn: el(id) }));

  // --- Toast (Top Layer R098 / R193) ---
  let toastTimer = 0;
  function showToast(message, durationMs = 1800) {
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.textContent = String(message ?? '');
    if (typeof toast.showPopover === 'function') {
      try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      try { toast.showPopover(); } catch {}
    }
    toast.classList.add('show');
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      if (typeof toast.hidePopover === 'function') {
        try { if (toast.matches(':popover-open')) toast.hidePopover(); } catch {}
      }
    }, durationMs);
  }

  // --- Preferences & Language (R233 / R042 / R100) ---
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  if (!choice) {
    try { choice = matchLanguage(localStorage.getItem(langStorageKey)); } catch {}
  }

  let soundEnabled = true;
  try {
    const savedSound = localStorage.getItem(soundStorageKey);
    if (savedSound === '0') soundEnabled = false;
    else if (savedSound === '1') soundEnabled = true;
  } catch {}

  let initialDurationSec = DEFAULT_DURATION_SEC;
  try {
    const savedDur = Number(localStorage.getItem(durationStorageKey));
    if (VALID_DURATIONS.includes(savedDur)) initialDurationSec = savedDur;
  } catch {}

  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const engine = createHourglassEngine({
    durationSec: initialDurationSec,
    initialTopFrac: 1 - OPENING_ELAPSED_FRAC,
    baseFlipMs: reducedMotion ? 360 : FLIP_DURATION_MS,
    nowMs: Date.now()
  });

  const verText = typeof RELEASE === 'string' ? RELEASE : 'v001';
  el('version').textContent = verText;
  const dialogVersion = el('dialogVersion');
  if (dialogVersion) dialogVersion.textContent = verText;

  language.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) {
    language.add(new Option(text.name, code));
  }

  function currentLang() {
    return choice || detectLanguage(navigator.languages, navigator.language);
  }

  function isFullscreenActive() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function syncDurationUI() {
    const activeSec = engine.getDurationSec();
    for (const item of DURATION_CONTROLS) {
      if (item.btn) {
        item.btn.setAttribute('aria-checked', item.sec === activeSec ? 'true' : 'false');
      }
    }
  }

  function syncSoundUI() {
    const t = messages[currentLang()] || messages.en;
    soundBtn.setAttribute('aria-pressed', soundEnabled ? 'true' : 'false');
    soundState.dataset.text = soundEnabled ? 'soundOn' : 'soundOff';
    soundState.textContent = soundEnabled ? t.soundOn : t.soundOff;
    if (soundWave1) soundWave1.toggleAttribute('hidden', !soundEnabled);
    if (soundWave2) soundWave2.toggleAttribute('hidden', !soundEnabled);
    if (soundSlash) soundSlash.toggleAttribute('hidden', soundEnabled);
  }

  function syncFullscreenUI() {
    if (!fullscreenBtn) return;
    const supported = Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);
    fullscreenBtn.hidden = !supported;
    if (!supported) return;
    const t = messages[currentLang()] || messages.en;
    const active = isFullscreenActive();
    fullscreenLabel.dataset.text = active ? 'fullscreenExit' : 'fullscreenEnter';
    fullscreenLabel.textContent = active ? t.fullscreenExit : t.fullscreenEnter;
  }

  let backdrop = null;

  function translate() {
    const code = currentLang();
    const t = messages[code] || messages.en;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t.title;
    language.options[0].textContent = t.auto;
    language.value = choice || 'auto';
    for (const id of ['language', 'help', 'close']) {
      const node = el(id);
      if (node && t[id]) node.setAttribute('aria-label', t[id]);
    }
    if (stage && t.stageAria) stage.setAttribute('aria-label', t.stageAria);
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (t[key]) node.textContent = t[key];
    }
    syncDurationUI();
    syncSoundUI();
    syncFullscreenUI();
    if (backdrop && typeof backdrop.translate === 'function') backdrop.translate();
    const moreApps = el('moreApps');
    if (moreApps) moreApps.setAttribute('aria-label', t.moreAppsAria);
    const fb = el('feedback');
    if (fb) {
      const params = new URLSearchParams({ app: 'hourglass', v: verText, lang: code });
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
    }
  }

  language.onchange = () => {
    choice = matchLanguage(language.value);
    try {
      if (choice) localStorage.setItem(langStorageKey, choice);
      else localStorage.removeItem(langStorageKey);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  // --- Immersive Auto-Fade Chrome (R243/R244 Accessible) ---
  let chromeTimer = 0;
  function canAutoHideChrome() {
    if (dialog && dialog.open) return false;
    if (chrome && chrome.contains(document.activeElement)) return false;
    return true;
  }
  function hideChrome() {
    clearTimeout(chromeTimer);
    if (backdrop && backdrop.isFraming()) {
      if (chrome && chrome.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      chrome.classList.add('is-immersive');
      return;
    }
    if (!canAutoHideChrome()) return;
    chrome.classList.add('is-immersive');
  }
  function scheduleChromeHide(delayMs = 3000) {
    clearTimeout(chromeTimer);
    chromeTimer = setTimeout(() => {
      if (canAutoHideChrome()) chrome.classList.add('is-immersive');
    }, delayMs);
  }
  let stageWakeSuppressUntil = 0;
  function wakeChrome(delayMs = 3200) {
    if (backdrop && backdrop.isFraming()) return;
    if (chrome.classList.contains('is-immersive')) stageWakeSuppressUntil = performance.now() + 140;
    chrome.classList.remove('is-immersive');
    scheduleChromeHide(delayMs);
  }

  chrome.addEventListener('focusin', () => {
    chrome.classList.remove('is-immersive');
    clearTimeout(chromeTimer);
  });
  chrome.addEventListener('focusout', () => {
    scheduleChromeHide(3000);
  });

  let helpOpenedByPointer = false;
  const helpBtn = el('help');
  helpBtn.addEventListener('pointerdown', () => {
    helpOpenedByPointer = true;
    helpBtn.dataset.pointerOpen = '1';
    clearTimeout(chromeTimer);
    chrome.classList.remove('is-immersive');
  });
  helpBtn.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      helpOpenedByPointer = false;
    }
  });
  helpBtn.onclick = e => {
    if (e && e.detail > 0 && helpBtn.dataset.pointerOpen !== '1' && performance.now() < stageWakeSuppressUntil) {
      return;
    }
    delete helpBtn.dataset.pointerOpen;
    clearTimeout(chromeTimer);
    chrome.classList.remove('is-immersive');
    dialog.showModal();
  };

  dialog.addEventListener('close', () => {
    const blurInvoker = helpOpenedByPointer;
    helpOpenedByPointer = false;
    if (blurInvoker) {
      if (document.activeElement === helpBtn) helpBtn.blur();
      queueMicrotask(() => {
        if (document.activeElement === helpBtn) helpBtn.blur();
      });
    }
    if (!(backdrop && backdrop.isFraming())) {
      scheduleChromeHide(2600);
    }
    requestFrame();
  });

  backdrop = typeof createRealBackdrop === 'function' ? createRealBackdrop({
    slug: 'hourglass',
    mode: 'webgl',
    dialog,
    stageEl: stage,
    showToast,
    onChange: () => requestFrame(),
    onEnterFraming: () => hideChrome(),
    onExitFraming: () => scheduleChromeHide(2600)
  }) : null;

  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside = event.clientX >= r.left && event.clientX <= r.right &&
      event.clientY >= r.top && event.clientY <= r.bottom;
    if (!inside) dialog.close();
  });

  // --- Screen WakeLock with Honest Non-Blocking Fallback (R020 / R188) ---
  let wakeSentinel = null;
  let wakeRequestPending = false;
  let wakeFallbackNotified = false;
  let wakeLockState = 'idle'; // 'idle' | 'active' | 'fallback'

  function handleWakeLockUnavailable(notifyUser) {
    wakeLockState = 'fallback';
    if (notifyUser && !wakeFallbackNotified) {
      wakeFallbackNotified = true;
      const t = messages[currentLang()] || messages.en;
      showToast(t.wakeLockFallback, 2400);
    }
  }

  async function syncWakeLock(notifyUser = false) {
    const shouldHold = document.visibilityState === 'visible' && engine.getTopFrac() > 0;
    if (!shouldHold) {
      if (wakeSentinel) {
        const s = wakeSentinel;
        wakeSentinel = null;
        wakeLockState = 'idle';
        try { await s.release(); } catch (err) { void err; }
      }
      return;
    }
    if (wakeSentinel || wakeRequestPending) return;
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      handleWakeLockUnavailable(notifyUser);
      return;
    }
    wakeRequestPending = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeRequestPending = false;
      if (document.visibilityState !== 'visible' || engine.getTopFrac() <= 0) {
        try { await sentinel.release(); } catch (err) { void err; }
        return;
      }
      wakeSentinel = sentinel;
      wakeLockState = 'active';
      sentinel.addEventListener('release', () => {
        if (wakeSentinel === sentinel) {
          wakeSentinel = null;
          if (wakeLockState === 'active') wakeLockState = 'idle';
        }
      });
    } catch (err) {
      wakeRequestPending = false;
      if (err) handleWakeLockUnavailable(notifyUser);
    }
  }

  // --- Procedural Web Audio: Crystalline Sand Whisper + Singing Bowl Chime (R192 / R194) ---
  let audioCtx = null;
  let audioUnlocked = false;
  let audioSuspendTimer = 0;
  let audioHoldUntilMs = 0;
  let sandNoiseNode = null;
  let sandGainNode = null;

  function buildSandNoiseNodes(ctx) {
    if (sandNoiseNode) return;
    const len = Math.floor(ctx.sampleRate * 2.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Smooth pink-velvet fine quartz friction texture (no harsh white hiss)
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.992 * b0 + w * 0.045;
      b1 = 0.955 * b1 + w * 0.085;
      b2 = 0.780 * b2 + w * 0.165;
      // Seamless crossfade at loop boundary
      const edge = Math.min(1, i / 1600, (len - 1 - i) / 1600);
      data[i] = (b0 + b1 + b2 + w * 0.06) * (0.65 + 0.35 * edge);
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1650, ctx.currentTime);
    hp.Q.setValueAtTime(0.65, ctx.currentTime);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3650, ctx.currentTime);
    bp.Q.setValueAtTime(0.95, ctx.currentTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(7600, ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.00001, ctx.currentTime);

    src.connect(hp);
    hp.connect(bp);
    bp.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    sandNoiseNode = src;
    sandGainNode = gain;
  }

  function ensureAudioUnlocked() {
    audioUnlocked = true;
    if (!soundEnabled) return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      try { audioCtx = new Ctx(); } catch { return null; }
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    buildSandNoiseNodes(audioCtx);
    return audioCtx;
  }

  function updateSandAudioGain(streamStrength, nowSec) {
    if (!audioCtx || !sandGainNode) return;
    const active = soundEnabled && audioUnlocked && document.visibilityState === 'visible' && streamStrength > 0.01;
    const ripple = 0.88 + 0.12 * Math.sin(nowSec * 1.9) * Math.cos(nowSec * 0.73);
    const targetGain = active ? (0.0175 * streamStrength * ripple) : 0.00001;
    try {
      sandGainNode.gain.setTargetAtTime(targetGain, audioCtx.currentTime, 0.065);
    } catch {}
  }

  function scheduleAudioSuspend(delayMs = 1500) {
    const now = performance.now();
    audioHoldUntilMs = Math.max(audioHoldUntilMs, now + delayMs);
    const waitMs = Math.max(40, Math.ceil(audioHoldUntilMs - now));
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = setTimeout(() => {
      if (!audioCtx || audioCtx.state !== 'running') return;
      if (performance.now() < audioHoldUntilMs - 20) {
        scheduleAudioSuspend(0);
        return;
      }
      if (!soundEnabled || engine.getTopFrac() <= 0) {
        updateSandAudioGain(0, 0);
        audioCtx.suspend().catch(() => {});
      }
    }, waitMs);
  }

  function playCompletionChime(previewScale = 1.0) {
    if (!soundEnabled || !audioUnlocked) return;
    const ctx = ensureAudioUnlocked();
    if (!ctx) return;

    const emit = () => {
      const t0 = ctx.currentTime + 0.01;
      // Warm spun-brass & crystal glass singing chime partials with subtle 1.3 Hz acoustic shimmer
      const partials = [
        [528.0, 0.072, 2.85],
        [529.3, 0.036, 2.65],
        [1057.5, 0.028, 1.85],
        [1589.0, 0.015, 1.25],
        [2418.0, 0.008, 0.75]
      ];
      for (const [freq, amp, decay] of partials) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(amp * previewScale, t0 + 0.016);
        g.gain.exponentialRampToValueAtTime(0.00008, t0 + decay);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + decay + 0.04);
      }
      if (engine.getTopFrac() <= 0) {
        scheduleAudioSuspend(3100);
      }
    };

    if (ctx.state === 'running') emit();
    else ctx.resume().then(emit).catch(() => {});
  }

  function playFlipTurnWhisper() {
    if (!soundEnabled || !audioUnlocked) return;
    const ctx = ensureAudioUnlocked();
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    // Soft muffled sand rush inside turned glass bulb
    const dur = 0.28;
    const count = Math.max(32, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, count, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < count; i++) {
      const u = i / count;
      const env = Math.sin(u * Math.PI) * Math.exp(-u * 2.1);
      lp = 0.86 * lp + (Math.random() * 2 - 1) * 0.14;
      ch[i] = lp * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(980, t0);
    bp.frequency.exponentialRampToValueAtTime(1850, t0 + dur);
    bp.Q.setValueAtTime(1.1, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.055, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(bp);
    bp.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  // --- Controls Wiring ---
  function performFlip(directionSign = 1, showFlipToast = false) {
    ensureAudioUnlocked();
    engine.triggerFlip(directionSign, Date.now());
    playFlipTurnWhisper();
    syncWakeLock(true);
    requestFrame();
    if (showFlipToast) {
      const t = messages[currentLang()] || messages.en;
      showToast(t.flipToast);
    }
  }

  for (const item of DURATION_CONTROLS) {
    if (!item.btn) continue;
    item.btn.onclick = () => {
      ensureAudioUnlocked();
      try { localStorage.setItem(durationStorageKey, String(item.sec)); } catch {}
      engine.setDuration(item.sec, Date.now(), true);
      syncDurationUI();
      playFlipTurnWhisper();
      syncWakeLock(true);
      requestFrame();
      const t = messages[currentLang()] || messages.en;
      const label = t[item.id] || `${item.sec / 60} min`;
      const msg = (t.durationToast || '{label}').replaceAll('{label}', label);
      showToast(msg);
    };
  }

  const durationGroup = el('durationGroup');
  if (durationGroup) {
    durationGroup.addEventListener('keydown', event => {
      const key = event.key;
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
      const pills = DURATION_CONTROLS.map(item => item.btn).filter(Boolean);
      if (!pills.length) return;
      const curIdx = Math.max(0, pills.indexOf(document.activeElement));
      const isRtl = document.documentElement.dir === 'rtl';
      let nextIdx = curIdx;
      if (key === 'Home') nextIdx = 0;
      else if (key === 'End') nextIdx = pills.length - 1;
      else if (key === 'ArrowDown' || key === (isRtl ? 'ArrowLeft' : 'ArrowRight')) {
        nextIdx = (curIdx + 1) % pills.length;
      } else {
        nextIdx = (curIdx - 1 + pills.length) % pills.length;
      }
      event.preventDefault();
      const targetBtn = pills[nextIdx];
      targetBtn.focus();
      targetBtn.click();
    });
  }

  if (flipBtn) {
    flipBtn.onclick = () => {
      if (dialog && dialog.open) dialog.close();
      hideChrome();
      performFlip(1, true);
    };
  }

  soundBtn.onclick = () => {
    soundEnabled = !soundEnabled;
    try { localStorage.setItem(soundStorageKey, soundEnabled ? '1' : '0'); } catch {}
    syncSoundUI();
    const t = messages[currentLang()] || messages.en;
    if (soundEnabled) {
      ensureAudioUnlocked();
      playCompletionChime(0.65);
      requestFrame();
      showToast(t.soundToastOn);
    } else {
      audioHoldUntilMs = 0;
      clearTimeout(audioSuspendTimer);
      updateSandAudioGain(0, 0);
      if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
      }
      showToast(t.soundToastOff);
    }
  };

  if (fullscreenBtn) {
    syncFullscreenUI();
    fullscreenBtn.onclick = async () => {
      try {
        if (isFullscreenActive()) {
          if (document.exitFullscreen) await document.exitFullscreen();
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        } else {
          const root = document.documentElement;
          if (root.requestFullscreen) await root.requestFullscreen();
          else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
        }
      } catch {}
      syncFullscreenUI();
    };
    document.addEventListener('fullscreenchange', syncFullscreenUI);
    document.addEventListener('webkitfullscreenchange', syncFullscreenUI);
  }

  if (shareBtn) {
    shareBtn.onclick = async () => {
      const t = messages[currentLang()] || messages.en;
      const url = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : '';
      const title = t.title || document.title;
      const text = t.shareText || title;
      const summary = url ? `${text} ${url}` : text;
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share(url ? { title, text, url } : { title, text });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(summary);
          showToast(t.shareCopied);
          return;
        } catch {}
      }
      try {
        const area = document.createElement('textarea');
        area.value = summary;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        showToast(ok ? t.shareCopied : t.shareFailed);
      } catch {
        showToast(t.shareFailed);
      }
    };
  }

  // --- Camera Setup (Studio 85mm Medium-Telephoto Elevated 3/4 Perspective) ---
  let viewWidth = window.innerWidth || 1280;
  let viewHeight = window.innerHeight || 800;
  let pixelRatio = 1;
  let activeDrag = null;
  let lastObjectTapMs = -1000;

  globalThis.webAppCanReload = () => !activeDrag && engine.getTopFrac() === 0 && !(backdrop && backdrop.isFraming());

  const camState = {
    pos: [0, 0, 7],
    right: [1, 0, 0],
    up: [0, 1, 0],
    fwd: [0, 0, -1],
    tanHalfFov: 0.24,
    aspect: 1.6
  };

  function normalize3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  function cross3(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0]
    ];
  }

  function updateCamera() {
    const aspect = Math.max(0.25, viewWidth / Math.max(1, viewHeight));
    camState.aspect = aspect;

    const yaw = 6.5 * (Math.PI / 180);
    const pitch = 12.2 * (Math.PI / 180);
    const target = [0.0, aspect < 0.72 ? 0.03 : 0.05, 0.0];

    const tanHalfFov = 0.242;
    camState.tanHalfFov = tanHalfFov;

    const minWorldW = aspect < 0.72 ? 2.16 : aspect < 1.0 ? 2.38 : 2.65;
    const minWorldH = aspect < 0.72 ? 3.12 : aspect > 1.85 ? 2.96 : 2.92;
    const distForH = (minWorldH * 0.5) / tanHalfFov;
    const distForW = (minWorldW * 0.5) / (tanHalfFov * aspect);
    const dist = Math.max(distForH, distForW);

    const dirX = Math.sin(yaw) * Math.cos(pitch);
    const dirY = Math.sin(pitch);
    const dirZ = Math.cos(yaw) * Math.cos(pitch);

    const pos = [
      target[0] + dirX * dist,
      target[1] + dirY * dist,
      target[2] + dirZ * dist
    ];
    const fwd = normalize3([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);
    const right = normalize3(cross3(fwd, [0, 1, 0]));
    const up = normalize3(cross3(right, fwd));

    camState.pos = pos;
    camState.right = right;
    camState.up = up;
    camState.fwd = fwd;
  }

  function worldToScreen(wx, wy, wz) {
    const dx = wx - camState.pos[0];
    const dy = wy - camState.pos[1];
    const dz = wz - camState.pos[2];
    const zCam = dx * camState.fwd[0] + dy * camState.fwd[1] + dz * camState.fwd[2];
    if (zCam <= 0.05) return [0, 0, 1];
    const xCam = dx * camState.right[0] + dy * camState.right[1] + dz * camState.right[2];
    const yCam = dx * camState.up[0] + dy * camState.up[1] + dz * camState.up[2];
    const ndcX = xCam / (zCam * camState.tanHalfFov * camState.aspect);
    const ndcY = yCam / (zCam * camState.tanHalfFov);
    const sx = (ndcX * 0.5 + 0.5) * viewWidth;
    const sy = (0.5 - ndcY * 0.5) * viewHeight;
    const pxPerUnit = (viewHeight * 0.5) / (zCam * camState.tanHalfFov);
    return [sx, sy, pxPerUnit];
  }

  function isPointNearHourglass(clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const [ox, oy] = backdrop ? backdrop.toObjectClient(clientX, clientY, rect) : [clientX, clientY];
    const px = ox - rect.left;
    const py = oy - rect.top;
    const [cx, cy, scale] = worldToScreen(0, 0.05, 0);
    const halfW = 0.72 * scale + 24;
    const halfH = 1.14 * scale + 24;
    return Math.abs(px - cx) <= halfW && Math.abs(py - cy) <= halfH;
  }

  // --- Pointer & Keyboard Gestures ---
  stage.addEventListener('pointerdown', event => {
    if (backdrop && backdrop.isFraming()) return;
    if (event.button !== undefined && event.button !== 0) return;
    if (activeDrag) return;
    ensureAudioUnlocked();

    const rect = stage.getBoundingClientRect();
    const [, oy] = backdrop ? backdrop.toObjectClient(event.clientX, event.clientY, rect) : [event.clientX, event.clientY];
    try { stage.setPointerCapture(event.pointerId); } catch {}
    activeDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startObjY: oy,
      lastY: event.clientY,
      lastMs: performance.now(),
      velY: 0,
      moved: false,
      dragging3D: false,
      nearObject: isPointNearHourglass(event.clientX, event.clientY),
      downAt: performance.now()
    };
  });

  stage.addEventListener('pointermove', event => {
    if (backdrop && backdrop.isFraming()) return;
    if (event.pointerType === 'mouse' && event.buttons === 0 && event.clientY < 76) {
      wakeChrome(3200);
    }
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;

    const dx = event.clientX - activeDrag.startX;
    const dy = event.clientY - activeDrag.startY;
    const rect = stage.getBoundingClientRect();
    const [, oy] = backdrop ? backdrop.toObjectClient(event.clientX, event.clientY, rect) : [event.clientX, event.clientY];
    const objDy = oy - activeDrag.startObjY;
    const effDy = Math.abs(objDy) > Math.abs(dy) ? objDy : dy;
    const nowP = performance.now();
    const dtMs = Math.max(1, nowP - activeDrag.lastMs);
    activeDrag.velY = 0.65 * activeDrag.velY + 0.35 * ((event.clientY - activeDrag.lastY) / dtMs);
    activeDrag.lastY = event.clientY;
    activeDrag.lastMs = nowP;

    if (Math.hypot(dx, dy) > 8) activeDrag.moved = true;

    if (Math.abs(dy) > 9 || Math.abs(effDy) > 12) {
      if (!activeDrag.dragging3D) {
        activeDrag.dragging3D = true;
        stage.classList.add('is-dragging');
        hideChrome();
        engine.beginDrag(Date.now());
      }
      const spanPx = Math.max(160, Math.min(viewHeight * 0.42, 300));
      const angle = (effDy / spanPx) * Math.PI * 0.88;
      engine.updateDrag(angle, Date.now());
      requestFrame();
    }
  });

  function finishPointer(event, cancelled = false) {
    if (!activeDrag || activeDrag.pointerId !== event.pointerId) return;
    const drag = activeDrag;
    activeDrag = null;
    stage.classList.remove('is-dragging');

    const dy = event.clientY - drag.startY;
    const rect = stage.getBoundingClientRect();
    const [, oy] = backdrop ? backdrop.toObjectClient(event.clientX, event.clientY, rect) : [event.clientX, event.clientY];
    const objDy = oy - drag.startObjY;
    const effDy = Math.abs(objDy) > Math.abs(dy) ? objDy : dy;
    if (drag.dragging3D) {
      const commit = !cancelled && (Math.abs(dy) >= 34 || Math.abs(effDy) >= 34 || Math.abs(drag.velY) >= 0.28);
      const dir = (Math.abs(effDy) >= 8 ? effDy : drag.velY) >= 0 ? 1 : -1;
      engine.endDrag(commit, dir, Date.now());
      if (commit) {
        playFlipTurnWhisper();
        syncWakeLock(true);
      }
      requestFrame();
      return;
    }

    if (!cancelled && drag.moved && (Math.abs(dy) >= 34 || Math.abs(effDy) >= 34)) {
      performFlip(effDy >= 0 ? 1 : -1, false);
      hideChrome();
      return;
    }

    if (!cancelled && !drag.moved && performance.now() - drag.downAt < 380) {
      const nowP = performance.now();
      if (drag.nearObject && nowP - lastObjectTapMs < 350) {
        lastObjectTapMs = -1000;
        hideChrome();
        performFlip(1, false);
        return;
      }
      if (drag.nearObject) {
        lastObjectTapMs = nowP;
      }
      if (chrome.classList.contains('is-immersive')) {
        wakeChrome(3500);
      } else if (!drag.nearObject) {
        hideChrome();
      }
    }
  }

  stage.addEventListener('pointerup', event => finishPointer(event, false));
  stage.addEventListener('pointercancel', event => finishPointer(event, true));

  window.addEventListener('keydown', event => {
    if (backdrop && backdrop.isFraming()) return;
    if (event.key === 'Tab') {
      chrome.classList.remove('is-immersive');
      scheduleChromeHide(4500);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (dialog && dialog.open) return;

    const activeTag = document.activeElement ? document.activeElement.tagName : '';
    const inControl = activeTag === 'BUTTON' || activeTag === 'SELECT' || activeTag === 'INPUT';

    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
      event.preventDefault();
      wakeChrome();
      dialog.showModal();
      return;
    }
    if (event.key === 'Escape') {
      wakeChrome(3800);
      return;
    }
    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      soundBtn.click();
      return;
    }
    if ((event.key === ' ' && !inControl) || event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      hideChrome();
      performFlip(1, false);
    }
  }, { capture: true });

  // ============================================================================
  // WebGL 2 Studio Optical Raytracer (Borosilicate Glass + Walnut + Brass + Sand)
  // ============================================================================
  const VERT_SRC = `#version 300 es
  const vec2 POS[3] = vec2[3](
    vec2(-1.0, -1.0),
    vec2( 3.0, -1.0),
    vec2(-1.0,  3.0)
  );
  void main() {
    gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
  }`;

  const FRAG_SRC = `#version 300 es
  precision highp float;

  uniform vec2 uRes;
  uniform vec3 uCamPos;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform vec3 uCamFwd;
  uniform float uTanHalfFov;

  uniform float uBodyAngle;
  uniform float uRelTilt;
  uniform float uCenterY;
  uniform float uTopLevel;
  uniform float uBotLevel;
  uniform float uTopSlope;
  uniform float uBotSlope;
  uniform float uTopVol;
  uniform float uBotVol;
  uniform float uSandTiltZ;
  uniform float uStreamActive;
  uniform float uTime;
  uniform int uHasBg;
  uniform sampler2D uBgSharp;
  uniform sampler2D uBgBlur;
  uniform float uBgBlurAmt;
  uniform vec4 uBgUv;
  uniform vec4 uObjTrans;
  uniform vec3 uEnvAvg;
  uniform vec3 uEnvTop;
  uniform vec3 uEnvBot;

  out vec4 fragColor;

  const float H_GLASS = 0.95;
  const float H_INNER = 0.925;
  const float R_CAP = 0.655;
  const float H_CAP_IN = 0.950;
  const float H_CAP_OUT = 1.075;
  const float Y_DESK = -1.080;
  const float R_PILLAR_RING = 0.565;
  const float R_ROD = 0.0235;
  const float CONE_C2 = 0.00018;
  const float CONE_C = 0.013416408;

  const int MAT_NONE = 0;
  const int MAT_DESK = 1;
  const int MAT_WOOD = 2;
  const int MAT_BRASS = 3;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash13(i + vec3(0,0,0)), hash13(i + vec3(1,0,0)), f.x),
          mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
          mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  // Rotate around 3D ergonomic studio flip axis u = normalize(vec3(0.28, 0.0, 0.96)) in XZ plane
  // Preserves exact +Y <-> -Y inversion at multiples of PI while keeping both glass bulbs in full view!
  vec3 rotFlip(vec3 v, float a) {
    const vec3 u = vec3(0.28, 0.0, 0.96);
    float c = cos(a), s = sin(a);
    return v * c + cross(u, v) * s + u * dot(u, v) * (1.0 - c);
  }

  // Exact borosilicate outer & inner curves + analytical derivatives dr/dy
  float rOuter(float y) {
    float ay = abs(y);
    float y2 = y * y;
    float u = clamp((ay - 0.54) / 0.41, 0.0, 1.0);
    float tap = u * u * (3.0 - 2.0 * u);
    return 0.084 + 0.426 * (1.0 - exp(-y2 / 0.064)) - 0.148 * tap * tap;
  }

  float drOuterDy(float y) {
    float sgn = y >= 0.0 ? 1.0 : -1.0;
    float ay = abs(y);
    float d1 = 0.426 * exp(-(y * y) / 0.064) * (2.0 * y / 0.064);
    float d2 = 0.0;
    if (ay > 0.54 && ay < 0.95) {
      float u = (ay - 0.54) / 0.41;
      float tap = u * u * (3.0 - 2.0 * u);
      float dtap = (6.0 * u * (1.0 - u)) / 0.41;
      d2 = -0.148 * 2.0 * tap * dtap * sgn;
    }
    return d1 + d2;
  }

  float rInner(float y) {
    float ay = abs(y);
    if (ay >= H_INNER) return 0.0;
    float y2 = y * y;
    float wall = 0.025 + 0.033 * exp(-y2 / 0.020);
    float dome = ay > 0.855 ? sqrt(max(0.0, 1.0 - pow((ay - 0.855) / 0.070, 2.0))) : 1.0;
    return max(0.0, (rOuter(y) - wall) * dome);
  }

  vec3 glassOuterNormal(vec3 p) {
    float rho = max(1e-5, length(p.xz));
    float dr = drOuterDy(p.y);
    return normalize(vec3(p.x / rho, -dr, p.z / rho));
  }

  vec3 glassInnerNormal(vec3 p) {
    float rho = max(1e-5, length(p.xz));
    const float eps = 0.0012;
    float dr = (rInner(p.y + eps) - rInner(p.y - eps)) / (2.0 * eps);
    return normalize(vec3(p.x / rho, -dr, p.z / rho));
  }

  // Analytical finite cylinder intersection (centered at (cx, cz), radius rad, y in [ymin, ymax])
  float intersectPillar(vec3 ro, vec3 rd, vec2 c, float rad, float ymin, float ymax, out vec3 outN) {
    vec2 oc = ro.xz - c;
    float a = dot(rd.xz, rd.xz);
    float b = dot(oc, rd.xz);
    float cc = dot(oc, oc) - rad * rad;
    float h = b * b - a * cc;
    outN = vec3(0.0, 1.0, 0.0);
    if (h < 0.0 || a < 1e-8) return -1.0;
    float sh = sqrt(h);
    float t = (-b - sh) / a;
    if (t > 0.001) {
      float y = ro.y + rd.y * t;
      if (y >= ymin && y <= ymax) {
        vec2 hp = oc + rd.xz * t;
        outN = normalize(vec3(hp.x, 0.0, hp.y));
        return t;
      }
    }
    return -1.0;
  }

  // Bounding finite cylinder [tMin, tMax] around origin
  vec2 boundCylinder(vec3 ro, vec3 rd, float rad, float ymin, float ymax) {
    float t0 = 0.001;
    float t1 = 20.0;
    if (abs(rd.y) > 1e-6) {
      float ty0 = (ymin - ro.y) / rd.y;
      float ty1 = (ymax - ro.y) / rd.y;
      t0 = max(t0, min(ty0, ty1));
      t1 = min(t1, max(ty0, ty1));
    } else if (ro.y < ymin || ro.y > ymax) {
      return vec2(1.0, -1.0);
    }
    float a = dot(rd.xz, rd.xz);
    if (a > 1e-7) {
      float b = dot(ro.xz, rd.xz);
      float c = dot(ro.xz, ro.xz) - rad * rad;
      float h = b * b - a * c;
      if (h < 0.0) return vec2(1.0, -1.0);
      float sh = sqrt(h);
      t0 = max(t0, (-b - sh) / a);
      t1 = min(t1, (-b + sh) / a);
    } else if (dot(ro.xz, ro.xz) > rad * rad) {
      return vec2(1.0, -1.0);
    }
    return vec2(t0, t1);
  }

  // Lathe-turned Walnut End Caps + Recessed Brass Collars & Pillar Bushings SDF
  float sdTurnedDisc(vec3 p, float cy, float rad, float halfH, float bev) {
    vec2 d = abs(vec2(length(p.xz), p.y - cy)) - vec2(rad - bev, halfH - bev);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - bev;
  }

  float sdCapsAndCollars(vec3 p, out int matId) {
    float ay = abs(p.y);
    vec3 sp = vec3(p.x, ay, p.z);

    // Turned black walnut disc with subtle rim lathe groove
    float dWood = sdTurnedDisc(sp, 1.0125, R_CAP, 0.0625, 0.020);
    float groove = exp(-pow((sp.y - 1.0125) / 0.011, 2.0)) * 0.0045;
    dWood += groove * smoothstep(R_CAP - 0.03, R_CAP, length(sp.xz));

    // Recessed brushed brass collar ferrule around glass stem
    float rxy = length(sp.xz);
    vec2 cd = abs(vec2(rxy - 0.376, sp.y - 0.935)) - vec2(0.024, 0.020);
    float dCollar = min(max(cd.x, cd.y), 0.0) + length(max(cd, 0.0)) - 0.006;

    // 3 brass pillar bushings & outer flush finials (offset so rear pillar never overlaps x=0 neck stream)
    const vec2 P0 = vec2(-0.5494,  0.1320);
    const vec2 P1 = vec2( 0.3891,  0.4096);
    const vec2 P2 = vec2( 0.1603, -0.5418);
    float pr = min(min(length(sp.xz - P0), length(sp.xz - P1)), length(sp.xz - P2));
    vec2 bd = abs(vec2(pr, sp.y - 0.942)) - vec2(0.037, 0.012);
    float dBush = min(max(bd.x, bd.y), 0.0) + length(max(bd, 0.0)) - 0.004;
    vec2 fn = abs(vec2(pr, sp.y - 1.073)) - vec2(0.032, 0.005);
    float dFinial = min(max(fn.x, fn.y), 0.0) + length(max(fn, 0.0)) - 0.003;

    float dBrass = min(dCollar, min(dBush, dFinial));
    if (dBrass < dWood) {
      matId = MAT_BRASS;
      return dBrass;
    }
    matId = MAT_WOOD;
    return dWood;
  }

  vec3 calcCapNormal(vec3 p) {
    int dm;
    const vec2 e = vec2(0.0007, 0.0);
    return normalize(vec3(
      sdCapsAndCollars(p + e.xyy, dm) - sdCapsAndCollars(p - e.xyy, dm),
      sdCapsAndCollars(p + e.yxy, dm) - sdCapsAndCollars(p - e.yxy, dm),
      sdCapsAndCollars(p + e.yyx, dm) - sdCapsAndCollars(p - e.yyx, dm)
    ));
  }

  // Trace opaque frame (Walnut caps, brass collars, 3 brass pillars) in local frame
  bool traceFrameLocal(vec3 roL, vec3 rdL, float tMax, out float bestT, out vec3 bestN, out int bestMat) {
    bestT = tMax;
    bestMat = MAT_NONE;
    bestN = vec3(0.0, 1.0, 0.0);

    // 1. 3 slender analytical brass pillars (120 deg apart, rear pillar cleanly offset from central sand stream)
    const vec2 PILLARS[3] = vec2[3](
      vec2(-0.5494,  0.1320),
      vec2( 0.3891,  0.4096),
      vec2( 0.1603, -0.5418)
    );
    for (int i = 0; i < 3; i++) {
      vec3 pn;
      float tp = intersectPillar(roL, rdL, PILLARS[i], R_ROD, -0.948, 0.948, pn);
      if (tp > 0.0 && tp < bestT) {
        bestT = tp;
        bestN = pn;
        bestMat = MAT_BRASS;
      }
    }

    // 2. Top & bottom walnut end-cap slabs (tight y-bounds + 44 steps for grazing top-face precision)
    for (int side = 0; side < 2; side++) {
      float ymin = side == 0 ? 0.910 : -1.0785;
      float ymax = side == 0 ? 1.0785 : -0.910;
      vec2 tb = boundCylinder(roL, rdL, R_CAP + 0.012, ymin, ymax);
      if (tb.x < tb.y && tb.x < bestT) {
        float t = max(0.001, tb.x);
        for (int s = 0; s < 44; s++) {
          if (t > tb.y || t >= bestT) break;
          int m;
          float d = sdCapsAndCollars(roL + rdL * t, m);
          if (d < 0.00075) {
            bestT = t;
            bestMat = m;
            bestN = calcCapNormal(roL + rdL * t);
            break;
          }
          t += max(0.0008, d * 0.94);
        }
      }
    }
    return bestMat != MAT_NONE;
  }

  vec3 sampleRealBg(vec2 suv, float extraBlur) {
    vec2 iuv = clamp(suv * uBgUv.xy + uBgUv.zw, 0.001, 0.999);
    vec3 s = texture(uBgSharp, iuv).rgb;
    vec3 b = texture(uBgBlur, iuv).rgb;
    return mix(s, b, clamp(uBgBlurAmt + extraBlur, 0.0, 1.0));
  }

  vec2 rayDirToScreenUV(vec3 dirW) {
    float aspect = uRes.x / max(1.0, uRes.y);
    float zc = max(0.05, dot(dirW, uCamFwd));
    float ndcX = dot(dirW, uCamRight) / (zc * uTanHalfFov * aspect);
    float ndcY = dot(dirW, uCamUp) / (zc * uTanHalfFov);
    vec2 pObjUv = vec2(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5);
    vec2 pObjFrag = pObjUv * uRes;
    float objScale = max(0.08, uObjTrans.z);
    return ((pObjFrag - 0.5 * uRes) * objScale + (vec2(0.5) + uObjTrans.xy) * uRes) / max(vec2(1.0), uRes);
  }

  // Studio Photography Softbox HDR Environment (High contrast negative-fill + crisp stripboxes + Real Photo Env)
  vec3 evalStudioEnv(vec3 rd) {
    float up = clamp(rd.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 sky = mix(vec3(0.22, 0.21, 0.195), vec3(0.50, 0.485, 0.458), smoothstep(0.38, 0.92, up));
    sky = mix(vec3(0.32, 0.305, 0.282), sky, smoothstep(0.14, 0.44, up));
    float horizonFlag = exp(-pow((rd.y + 0.02) * 6.5, 2.0));
    sky *= (1.0 - 0.52 * horizonFlag);

    vec3 lights = vec3(0.0);
    // Overhead key softbox
    if (rd.y > 0.08) {
      vec2 uv = rd.xz / rd.y;
      vec2 box = abs(uv - vec2(-0.28, 0.34)) - vec2(0.68, 0.46);
      float mask = 1.0 - smoothstep(-0.05, 0.16, max(box.x, box.y));
      lights += vec3(3.10, 3.02, 2.86) * mask;
    }

    // Crisp left-front vertical glass-contour stripbox & warm right-rear rim stripbox
    float vBand = smoothstep(-0.58, -0.22, rd.y) * (1.0 - smoothstep(0.52, 0.84, rd.y));
    vec2 az = normalize(rd.xz + vec2(1e-5));
    float leftStrip = smoothstep(0.84, 0.965, dot(az, normalize(vec2(-0.78, 0.62))));
    float rightStrip = smoothstep(0.87, 0.975, dot(az, normalize(vec2(0.82, 0.57))));
    lights += vec3(2.85, 2.88, 2.95) * vBand * leftStrip;
    lights += vec3(1.75, 1.64, 1.46) * vBand * rightStrip;

    if (uHasBg == 1) {
      vec2 ruv = clamp(vec2(0.5 + 0.42 * rd.x, 0.5 + 0.42 * rd.y), 0.02, 0.98);
      vec2 iuv = clamp(ruv * uBgUv.xy + uBgUv.zw, 0.001, 0.999);
      vec3 envTex = pow(texture(uBgBlur, iuv).rgb, vec3(2.2)) * 1.15;
      vec3 hemi = pow(mix(uEnvBot, uEnvTop, up), vec3(2.2)) * 1.15;
      vec3 realEnv = mix(hemi, envTex, 0.74);
      vec3 tint = mix(vec3(1.0), clamp(uEnvAvg * 1.75, vec3(0.58), vec3(1.42)), 0.35);
      return (realEnv * 0.96 + lights * 0.36) * tint;
    }

    return sky + lights;
  }

  // Seamless Warm Studio Cyclorama Backdrop & Desk Plane (zero hard horizon seam)
  vec3 evalBackdrop(vec3 ro, vec3 rd) {
    float gx = (rd.x + 0.06) * 0.58;
    float gy = (rd.y - 0.02) * 0.82;
    float vig = clamp(length(vec2(gx, gy)) * 1.22, 0.0, 1.0);
    return mix(vec3(0.575, 0.545, 0.500), vec3(0.355, 0.335, 0.306), smoothstep(0.04, 0.96, vig));
  }

  float deskShadowAndAO(vec3 p) {
    // Dynamic softbox ground shadow: crisp under resting walnut base, stretching into a soft airy
    // elliptical penumbra as the hourglass lifts and tilts horizontally during a 3D flip (HG-02)
    float lift = max(0.0, uCenterY);
    float tiltSin = abs(sin(uRelTilt));
    float airFactor = clamp(max(lift / 0.22, tiltSin), 0.0, 1.0);

    vec3 lDir = normalize(vec3(-0.26, 1.0, 0.24));
    vec2 offset = p.xz + lDir.xz * (0.05 + airFactor * 0.18);

    // Project along the hourglass's tilted ground axis perpendicular to flip axis u = (0.28, 0, 0.96)
    float along = dot(offset, vec2(-0.96, 0.28));
    float perp = dot(offset, vec2(0.28, 0.96));
    float rx = mix(R_CAP, 1.12, tiltSin) + airFactor * 0.16;
    float rz = mix(R_CAP, 0.46, tiltSin) + airFactor * 0.18;
    float rNorm = length(vec2(along / rx, perp / rz));

    // Radial softbox falloff from center (0.0) outward (1.0 + wide penumbra) so lifted shadow has no hard ring
    float edgeInner = mix(0.72, 0.08, airFactor);
    float edgeOuter = 1.20 + airFactor * 0.72;
    float keyShadow = smoothstep(edgeInner, edgeOuter, rNorm);

    // Mid-hourglass clear glass waist transmits more light than opaque walnut end caps when horizontal
    float waistTrans = tiltSin * exp(-pow(along / 0.36, 2.0)) * 0.07;
    float coreDark = mix(0.55, 0.81, airFactor) + waistTrans;

    // Crisp contact crevice ONLY when flat & resting on the studio desk
    float restFactor = (1.0 - smoothstep(0.02, 0.18, tiltSin)) * (1.0 - clamp(lift / 0.07, 0.0, 1.0));
    float rContact = length(p.xz);
    float crevice = smoothstep(R_CAP - 0.055, R_CAP + 0.075, rContact);

    // Warm glass-focused caustic glow hint when upright
    float caustic = exp(-pow(length(offset - vec2(0.06, -0.05)) / 0.22, 2.0)) * 0.09 * (1.0 - airFactor);

    return clamp(mix(coreDark, 1.0, keyShadow) * mix(1.0 - 0.80 * restFactor, 1.0, crevice) + max(0.0, caustic), 0.12, 1.05);
  }

  vec3 evalRealBgSrgbAtRay(vec3 sampleDirFromCam, vec3 roDesk, vec3 rdDesk, float extraBlur) {
    vec2 suv = rayDirToScreenUV(sampleDirFromCam);
    vec3 photo = sampleRealBg(suv, extraBlur);
    if (rdDesk.y < -0.0005) {
      float td = (Y_DESK - roDesk.y) / rdDesk.y;
      if (td > 0.001 && td < 16.0) {
        vec3 pDesk = roDesk + rdDesk * td;
        float occ = deskShadowAndAO(pDesk);
        float distFade = 1.0 - smoothstep(1.30, 2.75, length(pDesk.xz));
        float shMul = mix(1.0, min(1.0, occ), distFade);
        float caustic = max(0.0, occ - 1.0) * distFade;
        photo = photo * shMul + vec3(1.0, 0.92, 0.74) * caustic * (0.30 + 0.70 * dot(photo, vec3(0.3333)));
      }
    }
    return clamp(photo, 0.0, 1.0);
  }

  vec3 shadeDesk(vec3 p, vec3 roW, vec3 rdW) {
    vec3 cyc = evalBackdrop(roW, rdW);
    float distXZ = length(p.xz * vec2(0.52, 0.62));
    // Seamless infinity-curve cyclorama fade into backdrop (zero horizon line!)
    float cycBlend = smoothstep(1.35, 5.2, distXZ);
    float grain = (hash12(floor(p.xz * 260.0)) - 0.5) * 0.009 * (1.0 - cycBlend);
    vec3 tableTone = mix(vec3(0.585, 0.555, 0.510), cyc, clamp(distXZ * 0.22, 0.0, 1.0));
    vec3 shadowed = (tableTone + grain) * deskShadowAndAO(p);
    return mix(shadowed, cyc, cycBlend);
  }

  // Oiled American Black Walnut 3D Cathedral Grain (warm satin finish, natural low-contrast figure)
  vec3 shadeWalnut(vec3 pL, vec3 nW, vec3 vDirW) {
    float n1 = vnoise3(pL * vec3(1.9, 7.2, 2.0));
    float n2 = vnoise3(pL * vec3(6.2, 22.0, 6.2));
    float fiber = vnoise3(pL * vec3(48.0, 14.0, 48.0));
    float fineStreak = vnoise3(pL * vec3(12.0, 36.0, 38.0));
    float arch = (pL.x * pL.x) * 0.26 + sin(pL.x * 1.9 + n1 * 1.6) * 0.11;
    vec2 rc = vec2((abs(pL.y) - 1.01) * 3.4 + 0.34, (pL.z - 0.48) * 1.05 + arch) + 0.16 * n1 + 0.045 * n2;
    float rings = 0.5 + 0.5 * sin(length(rc) * 21.5 + n1 * 3.1);
    float pores = smoothstep(0.70, 0.96, fiber);

    vec3 darkHeart = vec3(0.064, 0.037, 0.022);
    vec3 richWalnut = vec3(0.102, 0.059, 0.035);
    vec3 warmVein = vec3(0.130, 0.077, 0.045);
    vec3 col = mix(darkHeart, richWalnut, smoothstep(0.16, 0.84, rings));
    col = mix(col, warmVein, smoothstep(0.70, 0.98, rings) * 0.38 + (fineStreak - 0.5) * 0.10);
    col *= (1.0 - pores * 0.26);

    float rough = mix(0.23, 0.35, pores * 0.60 + (1.0 - rings) * 0.30);
    vec3 keyL = normalize(vec3(-0.34, 0.84, 0.42));
    float diff = max(0.0, dot(nW, keyL)) * 0.88 + 0.34 * clamp(nW.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 h = normalize(keyL + vDirW);
    float spec = pow(max(0.0, dot(nW, h)), 36.0) * (1.0 - rough) * 0.42;
    float fres = 0.04 + 0.32 * pow(1.0 - max(0.0, dot(nW, vDirW)), 4.0);
    vec3 envSatin = evalStudioEnv(reflect(-vDirW, nW)) * (uHasBg == 1 ? 0.22 : 0.12) * fres;
    vec3 envTint = uHasBg == 1 ? mix(vec3(1.0), clamp(uEnvAvg * 1.70, vec3(0.68), vec3(1.32)), 0.26) : vec3(1.0);

    return (col * diff * 2.15 + vec3(0.96, 0.88, 0.76) * spec) * envTint + envSatin;
  }

  // Polished Machined Brass Shading (F0 = warm gold-brass)
  vec3 shadeBrass(vec3 pL, vec3 nW, vec3 vDirW) {
    float ndv = max(0.0, dot(nW, vDirW));
    vec3 f0 = vec3(0.88, 0.71, 0.38);
    vec3 fres = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
    // Subtle lathe micro-anisotropy along Y
    float brushed = (vnoise3(vec3(pL.x * 18.0, pL.y * 220.0, pL.z * 18.0)) - 0.5) * 0.035;
    vec3 reflDir = normalize(reflect(-vDirW, normalize(nW + vec3(0.0, brushed, 0.0))));
    vec3 env = evalStudioEnv(reflDir);
    vec3 keyL = normalize(vec3(-0.34, 0.84, 0.42));
    float glint = pow(max(0.0, dot(reflDir, keyL)), 72.0) * 0.55;
    // Slight AO near walnut cap junctions
    float capAO = smoothstep(0.0, 0.07, 0.955 - abs(pL.y)) * 0.25 + 0.75;
    return (env * fres * 0.88 + vec3(1.0, 0.93, 0.76) * glint) * capAO;
  }

  // Trace background behind or outside glass (Frame + Studio Desk + Seamless Backdrop / Real Photo)
  vec3 traceSceneBehind(vec3 roW, vec3 rdW, vec3 sampleDirFromCam, float extraBlur, out float hitTW, out bool hitOpaqueFrame) {
    hitTW = 1e9;
    hitOpaqueFrame = false;
    vec3 roBody = rotFlip(roW - vec3(0.0, uCenterY, 0.0), -uBodyAngle);
    vec3 rdBody = rotFlip(rdW, -uBodyAngle);

    float tFrame;
    vec3 nFrameL;
    int mFrame;
    bool hitF = traceFrameLocal(roBody, rdBody, 20.0, tFrame, nFrameL, mFrame);

    float tDesk = -1.0;
    if (rdW.y < -0.0005) {
      float td = (Y_DESK - roW.y) / rdW.y;
      if (td > 0.001 && td < 16.0) tDesk = td;
    }

    if (hitF && (tDesk < 0.0 || tFrame < tDesk)) {
      hitTW = tFrame;
      hitOpaqueFrame = true;
      vec3 pL = roBody + rdBody * tFrame;
      vec3 nW = rotFlip(nFrameL, uBodyAngle);
      if (mFrame == MAT_BRASS) return shadeBrass(pL, nW, -rdW);
      return shadeWalnut(pL, nW, -rdW);
    }
    if (uHasBg == 1) {
      vec3 realSrgb = evalRealBgSrgbAtRay(sampleDirFromCam, roW, rdW, extraBlur);
      return pow(realSrgb, vec3(2.2)) * 1.18;
    }
    if (tDesk > 0.0) {
      hitTW = tDesk;
      return shadeDesk(roW + rdW * tDesk, roW, rdW);
    }
    return evalBackdrop(roW, rdW);
  }

  // Sand height functions in sand-chamber frame (upright-oriented + relTilt gravity slump)
  vec2 evalGravitySlumpXZ() {
    vec3 upLocal = rotFlip(vec3(0.0, 1.0, 0.0), -uRelTilt);
    return clamp(upLocal.xz * 0.46, vec2(-0.48), vec2(0.48)) + vec2(0.0, uSandTiltZ * 0.08);
  }

  float evalTopSandH(vec2 xz) {
    float rho = length(xz);
    float ripple = (vnoise3(vec3(xz * 24.0, 1.7)) - 0.5) * 0.0035;
    return uTopLevel + uTopSlope * rho + dot(xz, evalGravitySlumpXZ()) + ripple;
  }

  float evalBotSandH(vec2 xz) {
    float rho = length(xz);
    float coneDrop = uBotSlope * (sqrt(rho * rho + CONE_C2) - CONE_C);
    float ripple = (vnoise3(vec3(xz * 26.0, 5.3)) - 0.5) * 0.0032;
    return uBotLevel - coneDrop + dot(xz, evalGravitySlumpXZ()) + ripple;
  }

  bool isPointInSand(vec3 p) {
    float ay = abs(p.y);
    if (ay >= H_INNER) return false;
    float rIn = rInner(p.y);
    if (length(p.xz) > rIn + 0.0015) return false;
    if (p.y >= 0.0) {
      if (uTopVol <= 0.00015) return false;
      return p.y <= evalTopSandH(p.xz);
    } else {
      if (uBotVol <= 0.00015) return false;
      return p.y <= evalBotSandH(p.xz);
    }
  }

  vec3 calcFreeSandNormal(vec3 p, bool isTop) {
    const float eps = 0.0025;
    if (isTop) {
      float hx = evalTopSandH(p.xz + vec2(eps, 0.0)) - evalTopSandH(p.xz - vec2(eps, 0.0));
      float hz = evalTopSandH(p.xz + vec2(0.0, eps)) - evalTopSandH(p.xz - vec2(0.0, eps));
      return normalize(vec3(-hx / (2.0 * eps), 1.0, -hz / (2.0 * eps)));
    } else {
      float hx = evalBotSandH(p.xz + vec2(eps, 0.0)) - evalBotSandH(p.xz - vec2(eps, 0.0));
      float hz = evalBotSandH(p.xz + vec2(0.0, eps)) - evalBotSandH(p.xz - vec2(0.0, eps));
      return normalize(vec3(-hx / (2.0 * eps), 1.0, -hz / (2.0 * eps)));
    }
  }

  // Fine Champagne-Quartz Sand Shading + Subsurface Scatter + Mica Crystal Sparkle
  vec3 shadeQuartzSand(vec3 pS, vec3 nS, vec3 vDirW, bool againstGlass) {
    // Micro-grain normal perturbation
    vec3 gCoord = pS * 145.0;
    vec3 grainN = vec3(
      vnoise3(gCoord + vec3(11.3, 0.0, 0.0)) - 0.5,
      vnoise3(gCoord + vec3(0.0, 23.7, 0.0)) - 0.5,
      vnoise3(gCoord + vec3(0.0, 0.0, 37.1)) - 0.5
    );
    vec3 nLocal = normalize(nS + grainN * (againstGlass ? 0.20 : 0.30));
    vec3 nW = rotFlip(nLocal, uRelTilt);

    // Fine grain albedo variation (warm ivory-champagne quartz + subtle golden amber grains)
    float gTone = vnoise3(pS * 195.0);
    float strat = 0.5 + 0.5 * sin(pS.y * 85.0 + vnoise3(pS * 14.0) * 2.5);
    vec3 ivoryQuartz = vec3(0.84, 0.72, 0.54);
    vec3 warmGoldSand = vec3(0.73, 0.58, 0.39);
    vec3 baseSand = mix(warmGoldSand, ivoryQuartz, 0.42 + 0.44 * gTone + 0.14 * strat);

    vec3 keyL = normalize(vec3(-0.46, 0.72, 0.52));
    vec3 fillL = normalize(vec3(0.55, 0.35, 0.75));
    float ndl = max(0.0, dot(nW, keyL));
    // Sculptural directional shading + soft wrap so 3D funnel crater & 32-deg lower cone pop crisply
    float wrapDiff = againstGlass
      ? clamp((dot(nW, keyL) + 0.36) / 1.36, 0.0, 1.0)
      : (0.68 * ndl + 0.32 * clamp((dot(nW, keyL) + 0.25) / 1.25, 0.0, 1.0));
    float fillDiff = max(0.0, dot(nW, fillL)) * 0.20;

    // Deep funnel-crater pit AO & glass-wall contact shadow
    float rho = length(pS.xz);
    float rIn = max(0.02, rInner(pS.y));
    float craterAO = (pS.y > 0.0 && !againstGlass)
      ? mix(0.50, 1.03, smoothstep(0.0, rIn * 0.78, rho))
      : 1.0;
    float wallContact = againstGlass
      ? mix(0.76, 1.0, clamp(dot(nW, vDirW) * 0.8 + 0.32, 0.0, 1.0))
      : mix(0.86, 1.0, smoothstep(rIn, rIn * 0.76, rho));

    vec3 lit = baseSand * (wrapDiff * 0.96 + fillDiff + 0.19) * craterAO * wallContact;
    // Warm subsurface forward scatter near limb
    float sss = pow(clamp(dot(-vDirW, keyL) * 0.5 + 0.5, 0.0, 1.0), 2.0) * 0.10;
    lit += vec3(0.88, 0.66, 0.38) * sss;

    // Delicate mica crystal micro-sparkles catching key light
    vec3 cell = floor(pS * 210.0);
    float sparkSeed = hash13(cell);
    if (sparkSeed > 0.955) {
      vec3 facet = normalize(nW + vec3(hash13(cell + 3.1) - 0.5, hash13(cell + 7.7) - 0.5, hash13(cell + 13.3) - 0.5) * 0.85);
      vec3 h = normalize(keyL + vDirW);
      float glint = pow(max(0.0, dot(facet, h)), 54.0) * (0.4 + 0.6 * ndl);
      lit += vec3(1.45, 1.36, 1.15) * glint;
    }

    if (uHasBg == 1) {
      lit *= mix(vec3(1.0), clamp(uEnvAvg * 1.70, vec3(0.72), vec3(1.28)), 0.22);
    }
    return lit;
  }

  // Exact root-refined outer/inner borosilicate glass intersection along [t0, t1]
  bool findGlassInterval(vec3 ro, vec3 rd, float t0, float t1, bool innerSurface, out float tEnter, out float tExit) {
    tEnter = -1.0;
    tExit = -1.0;
    const int STEPS = 40;
    float dt = (t1 - t0) / float(STEPS);
    if (dt <= 0.0) return false;

    float prevT = t0;
    vec3 p0 = ro + rd * t0;
    float prevF = length(p0.xz) - (innerSurface ? rInner(p0.y) : rOuter(p0.y));
    if (innerSurface && abs(p0.y) >= H_INNER) prevF = max(prevF, abs(p0.y) - H_INNER);

    if (prevF < 0.0) tEnter = t0;

    for (int i = 1; i <= STEPS; i++) {
      float curT = t0 + dt * float(i);
      vec3 pc = ro + rd * curT;
      float curF = length(pc.xz) - (innerSurface ? rInner(pc.y) : rOuter(pc.y));
      if (innerSurface && abs(pc.y) >= H_INNER) curF = max(curF, abs(pc.y) - H_INNER);

      if (prevF >= 0.0 && curF < 0.0 && tEnter < 0.0) {
        float a = prevT, b = curT;
        for (int k = 0; k < 6; k++) {
          float m = 0.5 * (a + b);
          vec3 pm = ro + rd * m;
          float fm = length(pm.xz) - (innerSurface ? rInner(pm.y) : rOuter(pm.y));
          if (innerSurface && abs(pm.y) >= H_INNER) fm = max(fm, abs(pm.y) - H_INNER);
          if (fm >= 0.0) a = m; else b = m;
        }
        tEnter = 0.5 * (a + b);
      } else if (prevF < 0.0 && curF >= 0.0 && tEnter >= 0.0) {
        float a = prevT, b = curT;
        for (int k = 0; k < 6; k++) {
          float m = 0.5 * (a + b);
          vec3 pm = ro + rd * m;
          float fm = length(pm.xz) - (innerSurface ? rInner(pm.y) : rOuter(pm.y));
          if (innerSurface && abs(pm.y) >= H_INNER) fm = max(fm, abs(pm.y) - H_INNER);
          if (fm < 0.0) a = m; else b = m;
        }
        tExit = 0.5 * (a + b);
        break;
      }
      prevT = curT;
      prevF = curF;
    }
    if (tEnter >= 0.0 && tExit < 0.0) tExit = t1;
    return tEnter >= 0.0 && tExit > tEnter + 0.0004;
  }

  vec3 acesTonemap(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    float objScale = max(0.08, uObjTrans.z);
    vec2 objFrag = (gl_FragCoord.xy - (vec2(0.5) + uObjTrans.xy) * uRes) / objScale + 0.5 * uRes;
    vec2 ndc = (objFrag / max(vec2(1.0), uRes)) * 2.0 - 1.0;
    float aspect = uRes.x / max(1.0, uRes.y);
    vec3 roW = uCamPos;
    vec3 rdW = normalize(uCamFwd + ndc.x * aspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);

    // 1. Trace opaque structural scene first (Front/Rear Pillars, Walnut Caps, Studio Desk)
    float tOpaqueW;
    bool hitPrimaryFrame;
    vec3 baseCol = traceSceneBehind(roW, rdW, rdW, 0.0, tOpaqueW, hitPrimaryFrame);
    float objectCoverage = hitPrimaryFrame ? 1.0 : 0.0;

    // 2. Transform ray into upright-aligned sand/glass chamber frame (rotated by uRelTilt)
    vec3 roS = rotFlip(roW - vec3(0.0, uCenterY, 0.0), -uRelTilt);
    vec3 rdS = rotFlip(rdW, -uRelTilt);

    vec2 tCyl = boundCylinder(roS, rdS, 0.52, -H_GLASS, H_GLASS);
    if (tCyl.x < tCyl.y && tCyl.x < tOpaqueW) {
      float tOut1, tOut2;
      if (findGlassInterval(roS, rdS, tCyl.x, tCyl.y, false, tOut1, tOut2) && tOut1 < tOpaqueW) {
        vec3 pOut1 = roS + rdS * tOut1;
        vec3 pOut2 = roS + rdS * tOut2;
        vec3 nOut1S = glassOuterNormal(pOut1);
        vec3 nOut2S = glassOuterNormal(pOut2);
        vec3 nOut1W = rotFlip(nOut1S, uRelTilt);
        vec3 nOut2W = rotFlip(nOut2S, uRelTilt);

        // Authentic Borosilicate Glass Fresnel (IOR = 1.474 -> F0 = 0.0367: crystal-clear center!)
        float ndv1 = clamp(dot(nOut1W, -rdW), 0.0, 1.0);
        float fFront = 0.0367 + (1.0 - 0.0367) * pow(1.0 - ndv1, 5.0);

        float tIn1, tIn2;
        bool entersCavity = findGlassInterval(roS, rdS, tOut1, tOut2, true, tIn1, tIn2);

        // Physical lateral refraction offset through curved double-wall borosilicate
        float glassWallThick = entersCavity
          ? ((tIn1 - tOut1) + (tOut2 - tIn2))
          : (tOut2 - tOut1);
        float refrScale = uHasBg == 1 ? 1.45 : 1.0;
        vec3 refrDirW = normalize(rdW - (nOut1W * 0.065 + nOut2W * 0.035) * refrScale * clamp(glassWallThick * 3.2, 0.15, 1.25));
        vec3 pExitW = roW + rdW * tOut2;
        vec3 refrSampleDir = normalize((pExitW + refrDirW * 2.35) - uCamPos);
        float dummyT;
        bool dummyFrame;
        vec3 behindGlassCol = traceSceneBehind(pExitW, refrDirW, refrSampleDir, 0.04 * clamp(glassWallThick * 2.4, 0.2, 1.0), dummyT, dummyFrame);

        // Ultra-pure borosilicate transmission (no milky haze; slight jewel depth only in thick pinched waist)
        vec3 beerTint = exp(-vec3(0.11, 0.065, 0.072) * glassWallThick);
        vec3 interiorCol = behindGlassCol * beerTint;

        float innerRimHighlight = 0.0;

        if (entersCavity) {
          vec3 nIn1W = rotFlip(glassInnerNormal(roS + rdS * tIn1), uRelTilt);
          float ndvIn = clamp(abs(dot(nIn1W, -rdW)), 0.0, 1.0);
          innerRimHighlight = 0.035 + 0.42 * pow(1.0 - ndvIn, 4.5);

          // Slightly refract ray entering inner chamber for authentic magnified sand look
          vec3 rdInS = normalize(rdS - nOut1S * 0.055);
          vec3 roInS = (roS + rdS * tIn1) - rdInS * tIn1;

          // Check sand volume & falling sand stream inside [tIn1, tIn2]
          bool hitSand = false;
          float tSand = tIn2;
          vec3 pSand = vec3(0.0);
          vec3 nSandS = vec3(0.0, 1.0, 0.0);
          bool againstGlass = false;

          vec3 pEntry = roS + rdS * (tIn1 + 0.0015);
          if (isPointInSand(pEntry)) {
            hitSand = true;
            tSand = tIn1;
            pSand = pEntry;
            nSandS = glassInnerNormal(pEntry);
            againstGlass = true;
          } else {
            // March through chamber air to test 3D funnel crater & 32-deg lower sand cone
            const int SAND_STEPS = 34;
            float sdt = (tIn2 - tIn1) / float(SAND_STEPS);
            float prevST = tIn1;
            for (int s = 1; s <= SAND_STEPS; s++) {
              float curST = tIn1 + sdt * float(s);
              vec3 ps = roInS + rdInS * curST;
              if (isPointInSand(ps)) {
                float a = prevST, b = curST;
                for (int k = 0; k < 5; k++) {
                  float m = 0.5 * (a + b);
                  if (isPointInSand(roInS + rdInS * m)) b = m;
                  else a = m;
                }
                tSand = 0.5 * (a + b);
                pSand = roInS + rdInS * tSand;
                nSandS = calcFreeSandNormal(pSand, pSand.y >= 0.0);
                hitSand = true;
                againstGlass = false;
                break;
              }
              prevST = curST;
            }
          }

          if (hitSand) {
            vec3 sandCol = shadeQuartzSand(pSand, nSandS, -rdW, againstGlass);
            // Front single-wall glass transmission over sand
            float frontWall = max(0.02, tIn1 - tOut1);
            interiorCol = sandCol * exp(-vec3(0.09, 0.055, 0.06) * frontWall);
          }

          // Central falling sand thread & cone-apex grain saltation mist
          if (uStreamActive > 0.005) {
            float aAxis = dot(rdInS.xz, rdInS.xz);
            if (aAxis > 1e-6) {
              float tAxis = -dot(roInS.xz, rdInS.xz) / aAxis;
              float maxStreamT = hitSand ? tSand : tIn2;
              if (tAxis > tIn1 && tAxis < maxStreamT) {
                vec3 pAx = roInS + rdInS * tAxis;
                float botApex = max(-H_INNER + 0.01, uBotLevel - 0.006);
                if (pAx.y <= 0.022 && pAx.y >= botApex) {
                  float dAxis = length(pAx.xz);
                  float drop = max(0.0, 0.022 - pAx.y);
                  // Continuity thinning under gravity + subtle organic flutter
                  float flutter = 1.0 + 0.08 * sin(pAx.y * 38.0 + uTime * 22.0);
                  float rStream = 0.0145 * uStreamActive * pow(1.0 + drop * 4.2, -0.20) * flutter;

                  float coreA = 1.0 - smoothstep(rStream * 0.45, rStream * 1.25, dAxis);
                  // Falling granular streak texture
                  float grainFlow = vnoise3(vec3(pAx.xz * 240.0, pAx.y * 68.0 + uTime * 29.0));
                  float streakAlpha = clamp(coreA * (0.68 + 0.42 * grainFlow), 0.0, 0.96);

                  // Bouncing micro-grain halo right above cone impact tip
                  float impactZone = smoothstep(0.085, 0.0, abs(pAx.y - botApex));
                  float splashR = 0.052 * uStreamActive;
                  if (impactZone > 0.01 && dAxis < splashR) {
                    float spNoise = hash13(floor(vec3(pAx.xz * 230.0, pAx.y * 190.0 - uTime * 34.0)));
                    float spMask = step(0.84, spNoise) * (1.0 - dAxis / splashR) * impactZone;
                    streakAlpha = max(streakAlpha, spMask * 0.78);
                  }

                  if (streakAlpha > 0.005) {
                    vec3 streamCol = mix(vec3(0.76, 0.61, 0.41), vec3(0.95, 0.85, 0.67), 0.45 + 0.55 * grainFlow);
                    interiorCol = mix(interiorCol, streamCol, streakAlpha);
                  }
                }
              }
            }
          }
        } else {
          // Ray passes purely through solid borosilicate wall (rim & thick pinched glass waist!)
          float waistGlow = exp(-pow(pOut1.y / 0.16, 2.0)) * 0.22;
          innerRimHighlight = 0.10 + waistGlow;
        }

        // Studio reflections on outer & inner borosilicate surfaces
        vec3 reflDir1 = reflect(rdW, nOut1W);
        vec3 envRefl1 = evalStudioEnv(reflDir1);
        vec3 keyL = normalize(vec3(-0.34, 0.84, 0.42));
        float specPeak = pow(max(0.0, dot(reflDir1, keyL)), 110.0) * 0.85;

        // Back/inner wall reflection adds real double-wall depth without fogging the center
        vec3 reflDir2 = reflect(rdW, -nOut2W);
        vec3 envRefl2 = evalStudioEnv(reflDir2);

        vec3 glassCol = interiorCol * (1.0 - fFront)
          + envRefl1 * fFront
          + envRefl2 * (innerRimHighlight * 0.24 * (1.0 - fFront))
          + vec3(1.0, 0.99, 0.96) * specPeak;

        // Smooth subpixel silhouette anti-aliasing at outer glass tangent
        float rimAA = smoothstep(0.0, 0.09, ndv1);
        float glassMask = clamp(rimAA * 0.94 + 0.06, 0.0, 1.0);
        baseCol = mix(baseCol, glassCol, glassMask);
        objectCoverage = max(objectCoverage, glassMask);
      }
    }

    // ACES Filmic Tone Mapping + sRGB Gamma + Direct sRGB Real Photo Shadow-Catcher Bypass + 1-LSB Dither
    vec3 col = acesTonemap(baseCol * 1.05);
    col = pow(col, vec3(1.0 / 2.2));
    if (uHasBg == 1) {
      vec3 directBgSrgb = evalRealBgSrgbAtRay(rdW, roW, rdW, 0.0);
      col = mix(directBgSrgb, col, objectCoverage);
    }
    float dither = (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
    fragColor = vec4(clamp(col + dither, 0.0, 1.0), 1.0);
  }`;

  let gl = null;
  let glProg = null;
  let glVao = null;
  let glUniforms = null;
  let ctx2d = null;

  function compileShader(context, type, src) {
    const sh = context.createShader(type);
    context.shaderSource(sh, src);
    context.compileShader(sh);
    if (!context.getShaderParameter(sh, context.COMPILE_STATUS)) {
      context.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initRenderer() {
    try {
      gl = stage.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false
      });
    } catch {
      gl = null;
    }

    if (gl) {
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (vs && fs) {
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          glProg = prog;
          glVao = gl.createVertexArray();
          const u = name => gl.getUniformLocation(prog, name);
          glUniforms = {
            uRes: u('uRes'),
            uCamPos: u('uCamPos'),
            uCamRight: u('uCamRight'),
            uCamUp: u('uCamUp'),
            uCamFwd: u('uCamFwd'),
            uTanHalfFov: u('uTanHalfFov'),
            uBodyAngle: u('uBodyAngle'),
            uRelTilt: u('uRelTilt'),
            uCenterY: u('uCenterY'),
            uTopLevel: u('uTopLevel'),
            uBotLevel: u('uBotLevel'),
            uTopSlope: u('uTopSlope'),
            uBotSlope: u('uBotSlope'),
            uTopVol: u('uTopVol'),
            uBotVol: u('uBotVol'),
            uSandTiltZ: u('uSandTiltZ'),
            uStreamActive: u('uStreamActive'),
            uTime: u('uTime'),
            uHasBg: u('uHasBg'),
            uBgSharp: u('uBgSharp'),
            uBgBlur: u('uBgBlur'),
            uBgBlurAmt: u('uBgBlurAmt'),
            uBgUv: u('uBgUv'),
            uObjTrans: u('uObjTrans'),
            uEnvAvg: u('uEnvAvg'),
            uEnvTop: u('uEnvTop'),
            uEnvBot: u('uEnvBot')
          };
          return;
        }
        gl.deleteProgram(prog);
      }
      gl = null;
    }
    ctx2d = stage.getContext('2d');
  }

  stage.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  });
  stage.addEventListener('webglcontextrestored', () => {
    initRenderer();
    resizeStage();
    requestFrame();
  });

  function resizeStage() {
    viewWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
    viewHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 800);
    const rawDpr = __isSwGL() ? Math.min(1, 960 / Math.max(1, viewWidth, viewHeight)) : Math.min(window.devicePixelRatio || 1, 2);
    // Strictly cap canvas pixels <= 8.0 MP & DPR <= 2 (well below R186 16.7 MP limit)
    const maxScale = Math.sqrt(8_000_000 / (viewWidth * viewHeight));
    pixelRatio = Math.min(rawDpr, maxScale);
    const pw = Math.max(1, Math.round(viewWidth * pixelRatio));
    const ph = Math.max(1, Math.round(viewHeight * pixelRatio));
    if (stage.width !== pw || stage.height !== ph) {
      stage.width = pw;
      stage.height = ph;
    }
    updateCamera();
  }

  function computeDeskSafeCenterY(relTilt) {
    // Smooth positive lift arc that clears Y_DESK at all tilt angles without dipping at 90 deg
    const extentY = 1.075 * Math.abs(Math.cos(relTilt)) + 0.655 * Math.abs(Math.sin(relTilt));
    const s = Math.sin(relTilt);
    return Math.max(0, extentY - 1.075) + 0.135 * s * s;
  }

  const bootPerfMs = performance.now();

  function renderWebGL(snap, nowPerfMs) {
    const centerY = computeDeskSafeCenterY(snap.relTilt);
    const timeSec = (nowPerfMs - bootPerfMs) * 0.001;

    gl.viewport(0, 0, stage.width, stage.height);
    gl.useProgram(glProg);
    gl.bindVertexArray(glVao);
    gl.uniform2f(glUniforms.uRes, stage.width, stage.height);
    gl.uniform3fv(glUniforms.uCamPos, camState.pos);
    gl.uniform3fv(glUniforms.uCamRight, camState.right);
    gl.uniform3fv(glUniforms.uCamUp, camState.up);
    gl.uniform3fv(glUniforms.uCamFwd, camState.fwd);
    gl.uniform1f(glUniforms.uTanHalfFov, camState.tanHalfFov);
    gl.uniform1f(glUniforms.uBodyAngle, snap.bodyAngle);
    gl.uniform1f(glUniforms.uRelTilt, snap.relTilt);
    gl.uniform1f(glUniforms.uCenterY, centerY);
    gl.uniform1f(glUniforms.uTopLevel, snap.topLevel);
    gl.uniform1f(glUniforms.uBotLevel, snap.botLevel);
    gl.uniform1f(glUniforms.uTopSlope, snap.craterSlope);
    gl.uniform1f(glUniforms.uBotSlope, snap.coneSlope);
    gl.uniform1f(glUniforms.uTopVol, snap.topVolume);
    gl.uniform1f(glUniforms.uBotVol, snap.botVolume);
    gl.uniform1f(glUniforms.uSandTiltZ, snap.sandTiltZ);
    gl.uniform1f(glUniforms.uStreamActive, snap.streamActive);
    gl.uniform1f(glUniforms.uTime, timeSec);
    if (backdrop) {
      backdrop.bindWebGLTextures(gl, 0, 1);
      const bu = backdrop.getWebGLUniforms(stage.width, stage.height);
      gl.uniform1i(glUniforms.uHasBg, bu.active ? 1 : 0);
      gl.uniform1i(glUniforms.uBgSharp, 0);
      gl.uniform1i(glUniforms.uBgBlur, 1);
      gl.uniform1f(glUniforms.uBgBlurAmt, bu.blur);
      gl.uniform4fv(glUniforms.uBgUv, bu.uvTrans);
      gl.uniform4fv(glUniforms.uObjTrans, bu.objTrans);
      gl.uniform3fv(glUniforms.uEnvAvg, bu.envAvg);
      gl.uniform3fv(glUniforms.uEnvTop, bu.envTop);
      gl.uniform3fv(glUniforms.uEnvBot, bu.envBot);
    } else {
      gl.uniform1i(glUniforms.uHasBg, 0);
      gl.uniform1i(glUniforms.uBgSharp, 0);
      gl.uniform1i(glUniforms.uBgBlur, 1);
      gl.uniform1f(glUniforms.uBgBlurAmt, 0);
      gl.uniform4f(glUniforms.uBgUv, 1, 1, 0, 0);
      gl.uniform4f(glUniforms.uObjTrans, 0, 0, 1, 0);
      gl.uniform3f(glUniforms.uEnvAvg, 0.55, 0.53, 0.50);
      gl.uniform3f(glUniforms.uEnvTop, 0.64, 0.65, 0.67);
      gl.uniform3f(glUniforms.uEnvBot, 0.46, 0.42, 0.37);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function renderCanvas2DFallback(snap) {
    if (!ctx2d) return;
    const centerY = computeDeskSafeCenterY(snap.relTilt);
    ctx2d.save();
    ctx2d.scale(pixelRatio, pixelRatio);

    const hasRealBg = Boolean(backdrop && backdrop.draw2DBackground(ctx2d, viewWidth, viewHeight, false));
    if (!hasRealBg) {
      const bgGrad = ctx2d.createRadialGradient(
        viewWidth * 0.48, viewHeight * 0.44, viewHeight * 0.06,
        viewWidth * 0.5, viewHeight * 0.5, Math.max(viewWidth, viewHeight) * 0.76
      );
      bgGrad.addColorStop(0, '#dbd5cc');
      bgGrad.addColorStop(1, '#a39d93');
      ctx2d.fillStyle = bgGrad;
      ctx2d.fillRect(0, 0, viewWidth, viewHeight);
    }

    const pose = backdrop && backdrop.isActive() ? backdrop.getPose() : { objX: 0, objY: 0, objScale: 1 };
    ctx2d.translate(viewWidth * (0.5 + (pose.objX || 0)), viewHeight * (0.5 + (pose.objY || 0)));
    ctx2d.scale(pose.objScale || 1, pose.objScale || 1);
    ctx2d.translate(-viewWidth * 0.5, -viewHeight * 0.5);

    const [cx, cy, sc] = worldToScreen(0, centerY, 0);

    // Desk contact shadow
    const [shX, shY] = worldToScreen(0, -1.075, 0);
    ctx2d.fillStyle = 'rgba(24, 21, 18, 0.24)';
    ctx2d.beginPath();
    ctx2d.ellipse(shX, shY + 6, 0.68 * sc, 0.16 * sc, 0, 0, Math.PI * 2);
    ctx2d.fill();

    ctx2d.translate(cx, cy);
    ctx2d.rotate(snap.relTilt);

    // Rear brass pillar
    ctx2d.strokeStyle = '#9f8047';
    ctx2d.lineWidth = Math.max(2.5, 0.042 * sc);
    ctx2d.beginPath();
    ctx2d.moveTo(-0.08 * sc, -0.95 * sc);
    ctx2d.lineTo(-0.08 * sc, 0.95 * sc);
    ctx2d.stroke();

    // Sand in upper & lower chambers (clipped to inner glass contour)
    ctx2d.save();
    ctx2d.beginPath();
    for (let i = -60; i <= 60; i++) {
      const y = (i / 60) * H_INNER;
      const r = rInnerAt(y) * sc;
      if (i === -60) ctx2d.moveTo(r, -y * sc);
      else ctx2d.lineTo(r, -y * sc);
    }
    for (let i = 60; i >= -60; i--) {
      const y = (i / 60) * H_INNER;
      const r = rInnerAt(y) * sc;
      ctx2d.lineTo(-r, -y * sc);
    }
    ctx2d.closePath();
    ctx2d.clip();

    const sandGrad = ctx2d.createLinearGradient(-0.45 * sc, 0, 0.45 * sc, 0);
    sandGrad.addColorStop(0, '#e0c69a');
    sandGrad.addColorStop(0.55, '#c7a471');
    sandGrad.addColorStop(1, '#987549');
    ctx2d.fillStyle = sandGrad;

    if (snap.topFrac > 0.001) {
      const rimY = (snap.topLevel + snap.craterSlope * 0.46) * sc;
      const pitY = snap.topLevel * sc;
      ctx2d.beginPath();
      ctx2d.moveTo(-0.5 * sc, -rimY);
      ctx2d.lineTo(0, -pitY);
      ctx2d.lineTo(0.5 * sc, -rimY);
      ctx2d.lineTo(0.5 * sc, 0);
      ctx2d.lineTo(-0.5 * sc, 0);
      ctx2d.closePath();
      ctx2d.fill();
    }

    if (snap.botFrac > 0.001) {
      const apexY = snap.botLevel * sc;
      const edgeY = (snap.botLevel - snap.coneSlope * 0.5) * sc;
      ctx2d.beginPath();
      ctx2d.moveTo(-0.5 * sc, -edgeY);
      ctx2d.lineTo(0, -apexY);
      ctx2d.lineTo(0.5 * sc, -edgeY);
      ctx2d.lineTo(0.5 * sc, H_INNER * sc);
      ctx2d.lineTo(-0.5 * sc, H_INNER * sc);
      ctx2d.closePath();
      ctx2d.fill();
    }

    if (snap.streamActive > 0.02) {
      ctx2d.strokeStyle = '#dfC496';
      ctx2d.lineWidth = Math.max(1.5, 0.024 * sc * snap.streamActive);
      ctx2d.beginPath();
      ctx2d.moveTo(0, 0);
      ctx2d.lineTo(0, -Math.max(-H_INNER, snap.botLevel) * sc);
      ctx2d.stroke();
    }
    ctx2d.restore();

    // Borosilicate glass outer contour & studio strip highlight
    ctx2d.beginPath();
    for (let i = -64; i <= 64; i++) {
      const y = (i / 64) * H_GLASS;
      const r = rOuterAt(y) * sc;
      if (i === -64) ctx2d.moveTo(r, -y * sc);
      else ctx2d.lineTo(r, -y * sc);
    }
    for (let i = 64; i >= -64; i--) {
      const y = (i / 64) * H_GLASS;
      const r = rOuterAt(y) * sc;
      ctx2d.lineTo(-r, -y * sc);
    }
    ctx2d.closePath();
    ctx2d.strokeStyle = 'rgba(255, 253, 248, 0.72)';
    ctx2d.lineWidth = 2.2;
    ctx2d.stroke();

    // Front 2 polished brass pillars
    for (const px of [-0.46, 0.50]) {
      const pg = ctx2d.createLinearGradient((px - 0.024) * sc, 0, (px + 0.024) * sc, 0);
      pg.addColorStop(0, '#7c5f2f');
      pg.addColorStop(0.38, '#f5de9e');
      pg.addColorStop(1, '#8c6b34');
      ctx2d.fillStyle = pg;
      ctx2d.fillRect((px - 0.022) * sc, -0.95 * sc, 0.044 * sc, 1.90 * sc);
    }

    // Walnut top & bottom end caps
    for (const sign of [-1, 1]) {
      const capY = sign * 1.012 * sc;
      const wg = ctx2d.createLinearGradient(-0.65 * sc, capY - 0.06 * sc, 0.65 * sc, capY + 0.06 * sc);
      wg.addColorStop(0, '#5a3924');
      wg.addColorStop(0.5, '#3e2617');
      wg.addColorStop(1, '#27170d');
      ctx2d.fillStyle = wg;
      ctx2d.beginPath();
      ctx2d.roundRect(-0.655 * sc, capY - 0.062 * sc, 1.31 * sc, 0.124 * sc, 0.022 * sc);
      ctx2d.fill();
    }

    ctx2d.restore();
  }

  function drawSnap(snap, nowPerfMs) {
    if (gl && glProg) renderWebGL(snap, nowPerfMs);
    else renderCanvas2DFallback(snap);
  }

  // --- rAF Render Loop with True Idle Sleep on Drain Completion ---
  let rafId = 0;

  function tick(nowPerfMs) {
    rafId = 0;
    if (document.visibilityState === 'hidden') return;

    const snap = engine.update(Date.now());
    drawSnap(snap, nowPerfMs);
    updateSandAudioGain(snap.streamActive, (nowPerfMs - bootPerfMs) * 0.001);

    if (snap.justCompleted) {
      playCompletionChime(1.0);
      syncWakeLock(false);
    }

    if (snap.isActive || activeDrag) {
      rafId = __scheduleNextTick(tick);
    } else {
      syncWakeLock(false);
      scheduleAudioSuspend(1600);
    }
  }

  function requestFrame() {
    if (rafId || document.visibilityState === 'hidden') return;
    rafId = requestAnimationFrame(tick);
  }

  window.addEventListener('resize', () => {
    resizeStage();
    drawSnap(engine.update(Date.now()), performance.now());
    requestFrame();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      updateSandAudioGain(0, 0);
      if (audioCtx && audioCtx.state === 'running') {
        audioCtx.suspend().catch(() => {});
      }
    } else {
      resizeStage();
      const snap = engine.update(Date.now());
      drawSnap(snap, performance.now());
      if (snap.justCompleted) playCompletionChime(1.0);
      syncWakeLock(false);
      if (snap.isActive) requestFrame();
    }
  });

  window.addEventListener('pagehide', () => {
    clearTimeout(chromeTimer);
    clearTimeout(toastTimer);
    clearTimeout(audioSuspendTimer);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (wakeSentinel) {
      const s = wakeSentinel;
      wakeSentinel = null;
      try { s.release().catch(() => {}); } catch {}
    }
    if (sandNoiseNode) {
      try { sandNoiseNode.stop(); } catch {}
      sandNoiseNode = null;
      sandGainNode = null;
    }
    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  });

  // Expose minimal read-only diagnostic hook for automated state/screenshot inspection
  globalThis.__hourglassDebug = {
    getSnapshot: () => engine.update(Date.now()),
    setTopFractionForTest: frac => {
      engine.setTopFractionDirect(frac, Date.now());
      drawSnap(engine.update(Date.now()), performance.now());
      requestFrame();
    }
  };

  // Boot sequence
  translate();
  initRenderer();
  resizeStage();
  drawSnap(engine.update(Date.now()), performance.now());
  syncWakeLock(false);
  scheduleChromeHide(3200);
  requestFrame();
})();
