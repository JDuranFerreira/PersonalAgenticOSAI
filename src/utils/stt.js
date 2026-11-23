/* ==========================================================================
   Agentic OS — Speech to Text (Milestone 1: microphone dictation)
   Uses the Web Speech API (window.webkitSpeechRecognition / SpeechRecognition).
   Falls back gracefully when unsupported.
 ========================================================================== */

const SpeechRecognition =
  typeof window !== "undefined"
    ? window.SpeechRecognition || window.webkitSpeechRecognition
    : null;

export function isSttSupported() {
  return Boolean(SpeechRecognition);
}

/* Shared wake-word matching. A leading wake word (or a common mis-hearing of
   it) is stripped from the command. While the mic is freshly armed, the wake
   word is optional; in "keep listening" mode later commands must include it
   (or follow a wake word spoken alone), which prevents Zazu's own spoken
   replies from being picked up as new commands. isMuted() suppresses audio
   captured while Zazu is speaking. */
export function createWakeMatcher(wakeWord, { onHeard, onInterim, isMuted, getRequireWake } = {}) {
  let awaitingCommand = false;
  // Whisper/base.en often renders "Zazu" as "Zachary", "zah zoo" or "the zoo".
  // Accept those too, so a mis-heard wake word never blocks a command.
  const wakeRe = new RegExp(
    `(?:^|\\s)(?:${wakeWord}|zah[\\s-]?zoo|the[\\s-]?zoo|zachary|zachoo|zazoo)(?=$|[\\s,.:;!?—–-])`,
    "i",
  );
  return function feed(text) {
    if (isMuted?.()) return; // Zazu is talking — ignore his own voice
    const clean = String(text || "").trim();
    if (!clean) return;
    onInterim?.(`Heard: ${clean}`); // show what was actually understood

    const wake = clean.match(wakeRe);
    if (wake) {
      const after = clean.slice(wake.index + wake[0].length).replace(/^[\s,:.;—–-]+/, "").trim();
      if (after) {
        awaitingCommand = false;
        onHeard?.(after);
      } else {
        awaitingCommand = true;
        onInterim?.("Zazu… waiting for your command");
      }
      return;
    }

    if (awaitingCommand || !getRequireWake?.()) {
      awaitingCommand = false;
      onHeard?.(clean);
    } else {
      onInterim?.('Say "Zazu" first, then your command');
    }
  };
}

export function startListening({ onResult, onEnd, onError, lang = "en-US" } = {}) {
  if (!isSttSupported()) {
    if (onError) onError(new Error("Speech recognition not supported"));
    return null;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.lang = lang;

  let finalText = "";

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalText += transcript;
      } else {
        interim += transcript;
      }
    }
    if (onResult) onResult(finalText + interim, event.results[event.results.length - 1].isFinal);
  };

  recognition.onend = () => {
    if (onEnd) onEnd(finalText);
  };

  recognition.onerror = (event) => {
    if (onError) onError(event.error);
  };

  recognition.start();
  return recognition;
}

export function stopListening(recognition) {
  if (recognition) {
    try { recognition.stop(); } catch {}
  }
}

/* --------------------------------------------------------------------------
   Wake-word listener ("Zazu, …")
   Continuous, self-restarting recognition. When a final transcript contains
   the wake word, the rest of the sentence is delivered as the command. If the
   wake word is spoken alone, the NEXT final utterance is taken as the command.
   Returns a handle with stop(); the caller owns the lifecycle.
   -------------------------------------------------------------------------- */
export function createWakeListener({ wakeWord = "zazu", onHeard, onInterim, onError, isMuted, getRequireWake } = {}) {
  if (!isSttSupported()) return null;

  let stopped = false;
  let rec = null;
  let restartTimer = null;
  let generation = 0;       // callbacks from a recycled recogniser are ignored
  let lastActivityAt = Date.now();
  const matcher = createWakeMatcher(wakeWord, { onHeard, onInterim, isMuted, getRequireWake });

  // Chrome's continuous mode is fragile: after a few silence-driven end/restart
  // cycles it can stay "running" while silently delivering no results. Use
  // one-shot recognition with an explicit restart, plus a watchdog that recycles
  // an instance which emits no events at all (the classic "worked once" failure).
  function scheduleRestart(delay) {
    if (stopped || restartTimer) return;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      start();
    }, delay);
  }

  function start() {
    if (stopped || rec) return;
    const gen = ++generation;
    lastActivityAt = Date.now();

    let instance;
    try {
      instance = new SpeechRecognition();
    } catch {
      scheduleRestart(1000);
      return;
    }
    rec = instance;
    instance.continuous = false;   // one utterance, then a clean restart
    instance.interimResults = true;
    instance.lang = "en-US";

    instance.onresult = (event) => {
      if (stopped || gen !== generation) return;
      lastActivityAt = Date.now();
      let finalText = "";
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += t;
        else interimText += t;
      }
      if (interimText && onInterim) onInterim(interimText);
      if (finalText.trim()) matcher(finalText);
    };

    instance.onerror = (event) => {
      if (stopped || gen !== generation) return;
      lastActivityAt = Date.now();
      // "no-speech" and "aborted" are normal for a persistent listener
      if (event.error !== "no-speech" && event.error !== "aborted" && onError) {
        onError(event.error);
      }
    };

    instance.onend = () => {
      if (stopped || gen !== generation) return;
      lastActivityAt = Date.now();
      rec = null;
      scheduleRestart(250);
    };

    try {
      instance.start();
    } catch {
      // start() throws if an instance is already running — recycle it cleanly
      // instead of losing the listener forever.
      if (rec === instance) rec = null;
      scheduleRestart(500);
    }
  }

  function recycle() {
    if (stopped) return;
    const old = rec;
    generation++;            // make the old instance's callbacks inert
    if (old) {
      try { old.onresult = old.onend = old.onerror = null; old.stop(); } catch { /* already stopped */ }
    }
    rec = null;
    scheduleRestart(250);
  }

  // If a recogniser emits no events for 20 s it is dead — start a fresh one.
  const watchdog = setInterval(() => {
    if (stopped) return;
    if (rec && Date.now() - lastActivityAt > 20000) recycle();
  }, 5000);

  start();

  return {
    stop() {
      stopped = true;
      clearTimeout(restartTimer);
      clearInterval(watchdog);
      generation++;
      const old = rec;
      rec = null;
      if (old) {
        try { old.onresult = old.onend = old.onerror = null; old.stop(); } catch { /* already stopped */ }
      }
    },
  };
}

/* --------------------------------------------------------------------------
   Recorder wake-word listener — fallback for browsers whose Web Speech API
   has no engine (Opera, Brave, Firefox). Captures the microphone, segments
   speech by silence (RMS metering), and transcribes each segment through the
   local proxy: POST /api/transcribe → Cloudflare Workers AI Whisper.
   Returns a handle with stop(); the caller owns the lifecycle.
   -------------------------------------------------------------------------- */
export function isRecorderSttAvailable() {
  return typeof navigator !== "undefined"
    && Boolean(navigator.mediaDevices?.getUserMedia)
    && typeof window !== "undefined"
    && typeof window.MediaRecorder === "function";
}

/* Opera and some other Chromium builds expose the Web Speech API surface but
   ship no recognition service, so recognition "listens" silently forever.
   Detect them and prefer the recorder path. */
export function isRecorderFallbackPreferred() {
  if (typeof navigator === "undefined") return false;
  return /\b(?:OPR|Opera)[/ ]/.test(navigator.userAgent);
}

/* True when wake-word listening is possible in this browser by either path. */
export function canWakeListen() {
  return isSttSupported() || isRecorderSttAvailable();
}

export function createRecorderWakeListener({ wakeWord = "zazu", onHeard, onInterim, onError, isMuted, getRequireWake } = {}) {
  if (!isRecorderSttAvailable()) return null;

  const PROXY = "http://127.0.0.1:5175";
  let stopped = false;
  let stream = null;
  let audioCtx = null;
  let recorder = null;
  let meter = null;

  const matcher = createWakeMatcher(wakeWord, { onHeard, onInterim, isMuted, getRequireWake });

  async function transcribe(blob) {
    const res = await fetch(`${PROXY}/api/transcribe`, {
      method: "POST",
      headers: { "Content-Type": blob.type || "audio/webm" },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return String(data.text || "");
  }

  async function run() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      onError?.(err?.name === "NotAllowedError" ? "not-allowed" : (err?.message || "microphone unavailable"));
      return;
    }
    if (stopped) { release(); return; }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);

    const mime = ["audio/webm;codecs=opus", "audio/webm"]
      .find((t) => window.MediaRecorder.isTypeSupported?.(t)) || undefined;

    const TICK_MS = 50;        // RMS sampling interval
    const SILENCE_MS = 900;    // trailing silence that ends a segment
    const MIN_SPEECH_MS = 180; // shorter bursts ("Zazu") were being dropped as noise
    const MAX_SEGMENT_MS = 30000; // cap request size; flush long speech early
    const LOUD_RMS = 0.02;

    let speaking = false;
    let spokenMs = 0;
    let silenceMs = 0;
    let segmentSpokenMs = 0; // captured at stop; onstop fires asynchronously

    function startSegment() {
      const seg = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      const usedMime = seg.mimeType || mime || "audio/webm";
      seg.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      seg.onstop = () => {
        // A newer segment may already own `recorder` — never clear that.
        if (recorder === seg) recorder = null;
        if (stopped) return;
        if (segmentSpokenMs < MIN_SPEECH_MS) return; // background noise, ignore
        const blob = new Blob(chunks, { type: usedMime });
        if (blob.size < 1024) return;
        transcribe(blob)
          .then((text) => matcher(text))
          .catch((err) => onError?.(String(err.message || err)));
      };
      recorder = seg;
      seg.start();
    }

    function stopSegment() {
      if (recorder && recorder.state === "recording") {
        // Capture this segment's duration before the next segment can reset
        // the shared counter in the metering loop.
        segmentSpokenMs = spokenMs;
        recorder.stop();
      }
    }

    meter = setInterval(() => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);
      const loud = rms >= LOUD_RMS;

      if (!speaking && loud) {
        speaking = true;
        spokenMs = 0;
        silenceMs = 0;
        onInterim?.("Zazu is listening…");
        startSegment();
      } else if (speaking) {
        if (loud) {
          spokenMs += TICK_MS;
          silenceMs = 0;
        } else {
          silenceMs += TICK_MS;
        }
        if (silenceMs >= SILENCE_MS || spokenMs >= MAX_SEGMENT_MS) {
          speaking = false;
          stopSegment();
        }
      }
    }, TICK_MS);
  }

  function release() {
    if (meter) { clearInterval(meter); meter = null; }
    if (recorder && recorder.state === "recording") {
      try { recorder.stop(); } catch { /* already stopped */ }
    }
    recorder = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (audioCtx) { try { audioCtx.close(); } catch { /* already closed */ } }
    audioCtx = null;
  }

  run();

  return {
    stop() {
      stopped = true;
      release();
    },
  };
}
