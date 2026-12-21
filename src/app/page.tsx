"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Analysis, Equipment, LogEntry, Worker } from "@/lib/types";
import { duplicateGroups, findEquipmentMatch, normalizeEquipmentName } from "@/lib/normalize";
import { isSpecificEquipmentName, normalizeSerial, resolveEquipmentIdentity } from "@/lib/equipmentIdentity";
import { MicToggle } from "@/lib/micToggle";
import { AudioRecorder, audioExtension, pickRecorderMime, prefersRecorderPath } from "@/lib/audioRecorder";

/* Two modes, decided by the server (/api/session):
   - "supabase": real backend. PIN login sets a signed httpOnly cookie; all
     logs/equipment/workers/alerts go through authenticated /api routes.
   - "demo": Supabase env absent. Labeled localStorage-only demo on this device. */
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));
const api = async (path: string, init?: RequestInit) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
  return d;
};

export default function Home() {
  const [mode, setMode] = useState<"loading" | "demo" | "supabase">("loading");
  const [managerPinSet, setManagerPinSet] = useState(false);
  const [role, setRole] = useState<"picker" | "worker" | "manager">("picker");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [alertsData, setAlertsData] = useState<any>(null);
  const [workers, setWorkers] = useState<any[]>([]);
  const [managerPin, setManagerPin] = useState(""); // demo mode only
  const [me, setMe] = useState<{ name: string } | null>(null);
  const [tab, setTab] = useState("login");
  const [query, setQuery] = useState(""); const [filter, setFilter] = useState("all");
  const [name, setName] = useState(""); const [pin, setPin] = useState(""); const [setupCode, setSetupCode] = useState("");
  const [err, setErr] = useState("");
  const [eqName, setEqName] = useState(""); const [eqType, setEqType] = useState(""); const [eqRanch, setEqRanch] = useState("");
  const [eqSerial, setEqSerial] = useState("");
  const [text, setText] = useState(""); const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [analyzeMode, setAnalyzeMode] = useState(""); const [busy, setBusy] = useState(false);
  const [analyzeWarning, setAnalyzeWarning] = useState(""); // provider failure detail, shown not hidden
  const [listening, setListening] = useState(false); // browser dictation
  const [recording, setRecording] = useState(false); // MediaRecorder (iOS/PWA)
  const [transcribingFor, setTranscribingFor] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState("");
  const [transcriptionConfigured, setTranscriptionConfigured] = useState<boolean | null>(null);
  const micRef = useRef<MicToggle | null>(null);
  const recorderRef = useRef<AudioRecorder | null>(null);
  const [listeningFor, setListeningFor] = useState("note"); // "note" or a clarifying field
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(false); // verified by an audible test phrase
  const [speechError, setSpeechError] = useState("");
  const [listenSeconds, setListenSeconds] = useState(0);
  const listenStartedAt = useRef(0);
  const speechGeneration = useRef(0);
  const speechTimers = useRef<any[]>([]);
  const speechArmed = useRef(false); // set by a tap/mic interaction, for autoplay policies
  const utterancesRef = useRef<any[]>([]); // keep refs: GC'd utterances lose onend in Chrome
  const resumeTimer = useRef<any>(null); // periodic resume() vs iOS pausing long speech
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [logForm, setLogForm] = useState<any>(null);   // manager editing a log
  const [eqForm, setEqForm] = useState<any>(null);     // manager editing equipment
  const demo = mode === "demo";


  function stopSpeech() {
    speechGeneration.current += 1;
    speechTimers.current.forEach(t => clearTimeout(t)); speechTimers.current = [];
    if (resumeTimer.current) { clearInterval(resumeTimer.current); resumeTimer.current = null; }
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeakingKey(null);
  }
  const speechSupported = () => typeof window !== "undefined" &&
    "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  function primeSpeech() {
    // Unlock speech INSIDE the user gesture (Analyze/chip/mic tap) so the
    // later async auto-read is allowed. iOS Safari only honors
    // speechSynthesis.speak() called synchronously in a gesture handler
    // (or after such an unlock); getVoices()/resume() alone do NOT unlock
    // it — that was the "listening portion doesn't work" bug. A near-silent
    // primer utterance is the standard unlock.
    speechArmed.current = true;
    if (!speechSupported() || soundOn) return;
    try {
      const synth = window.speechSynthesis;
      synth.getVoices(); // kick off async voice loading
      if (synth.speaking || synth.pending) { synth.resume(); return; }
      const primer = new SpeechSynthesisUtterance(" ");
      primer.volume = 0.01; primer.rate = 1;
      utterancesRef.current = [primer];
      synth.speak(primer);
      synth.resume();
    } catch { /* explicit Activar sonido button remains */ }
  }
  /** Split into <=160-char sentence chunks: iOS Safari stalls/pauses on
   *  long utterances and drops queued ones; short chunks survive. */
  function speechChunks(parts: string[]): string[] {
    const chunks: string[] = [];
    for (const part of parts) {
      const sentences = part.match(/[^.!?]+[.!?]*\s*/g) ?? [part];
      let buf = "";
      for (const sentence of sentences) {
        if ((buf + sentence).length > 160 && buf) { chunks.push(buf.trim()); buf = ""; }
        buf += sentence;
        while (buf.length > 160) { // one very long sentence: hard-split
          const cut = buf.lastIndexOf(" ", 160);
          chunks.push(buf.slice(0, cut > 40 ? cut : 160).trim());
          buf = buf.slice(cut > 40 ? cut : 160);
        }
      }
      if (buf.trim()) chunks.push(buf.trim());
    }
    return chunks.filter(Boolean);
  }
  /** Speak Spanish parts. iOS rules that shaped this:
   *  1) speak() must run SYNCHRONOUSLY in the tap handler — the old code
   *     queued it in a 90ms setTimeout after cancel(), which broke the
   *     gesture chain and iOS silently dropped it. Now: cancel only if
   *     something is actually speaking/pending, and only then delay.
   *  2) onstart verifies sound really started (sets soundOn); onerror or
   *     a no-start watchdog retries once with the default voice, then
   *     shows a visible error — never silent failure.
   *  3) iOS pauses long speech; a periodic resume() keeps it going. */
  function speakSpanish(parts: string[], key: string, attempt = 0) {
    const clean = speechChunks(parts.map(x => x.trim()).filter(Boolean));
    if (!clean.length) return;
    if (!speechSupported()) {
      setSpeechError("Este navegador no puede leer en voz alta. Use Chrome o Safari. / This browser cannot read aloud. Use Chrome or Safari.");
      return;
    }
    const synth = window.speechSynthesis;
    const wasBusy = synth.speaking || synth.pending;
    stopSpeech();
    const generation = speechGeneration.current;
    setSpeakingKey(key); setSpeechError("");
    let started = false;
    const begin = () => {
      if (speechGeneration.current !== generation) return;
      const voices = synth.getVoices();
      const voice = attempt > 0 ? undefined // retry: browser default voice
        : voices.find(v => /^es[-_](MX|US|419)$/i.test(v.lang) && v.localService) ||
          voices.find(v => /^es[-_](MX|US|419)$/i.test(v.lang)) ||
          voices.find(v => /^es([-_]|$)/i.test(v.lang));
      utterancesRef.current = clean.map((part, i) => {
        const utterance = new SpeechSynthesisUtterance(part);
        utterance.lang = voice?.lang || "es-MX";
        if (voice) utterance.voice = voice;
        utterance.rate = 0.92; utterance.pitch = 1; utterance.volume = 1;
        utterance.onstart = () => {
          if (speechGeneration.current !== generation) return;
          started = true; setSoundOn(true); setSpeechError("");
        };
        utterance.onend = () => {
          if (i === clean.length - 1 && speechGeneration.current === generation) {
            setSpeakingKey(null);
            if (resumeTimer.current) { clearInterval(resumeTimer.current); resumeTimer.current = null; }
          }
        };
        utterance.onerror = (e: any) => {
          if (speechGeneration.current !== generation) return;
          const code = String(e?.error ?? "unknown");
          if (code === "interrupted" || code === "canceled") return; // our own stop
          if (!started && attempt === 0) { speakSpanish(clean, key, 1); return; }
          setSpeakingKey(null); setSoundOn(false);
          setSpeechError(`No se pudo reproducir el sonido (${code}). Toque "Activar sonido", revise el volumen y el interruptor de silencio. / Sound was blocked (${code}). Tap "Turn sound on", check volume and the silent switch.`);
        };
        return utterance;
      });
      utterancesRef.current.forEach(u => synth.speak(u));
      synth.resume();
      // iOS pauses synthesis after ~15s / on lock; nudge it while speaking.
      if (resumeTimer.current) clearInterval(resumeTimer.current);
      resumeTimer.current = setInterval(() => {
        if (speechGeneration.current !== generation) {
          clearInterval(resumeTimer.current); resumeTimer.current = null; return;
        }
        if (synth.paused) synth.resume();
      }, 5000);
      // Watchdog: queued but never started = autoplay policy blocked it.
      // pending-without-speaking also counts as blocked after one resume.
      let nudged = false;
      const watchdog = setTimeout(() => {
        if (speechGeneration.current !== generation || started) return;
        if (synth.speaking) { started = true; setSoundOn(true); return; }
        if (synth.pending && !nudged) {
          nudged = true; synth.resume();
          speechTimers.current.push(setTimeout(() => {
            if (speechGeneration.current !== generation || started || synth.speaking) return;
            if (attempt === 0) { speakSpanish(clean, key, 1); return; }
            setSpeakingKey(null); setSoundOn(false);
            setSpeechError('El navegador bloqueó el sonido. Toque "Activar sonido" para escucharlo. / The browser blocked sound. Tap "Turn sound on" to hear it.');
          }, 1500));
          return;
        }
        if (attempt === 0) { speakSpanish(clean, key, 1); return; }
        setSpeakingKey(null); setSoundOn(false);
        setSpeechError('El navegador bloqueó el sonido. Toque "Activar sonido" para escucharlo. / The browser blocked sound. Tap "Turn sound on" to hear it.');
      }, 1800);
      speechTimers.current.push(watchdog);
    };
    if (wasBusy) {
      // Chrome drops speak() in the same tick as cancel(); wait a beat.
      // (Gesture chain is already established when speech was playing.)
      speechTimers.current.push(setTimeout(begin, 90));
    } else {
      begin(); // synchronous, inside the tap gesture — iOS requirement
    }
  }
  /** Explicit sound-on priming: speaks an audible test phrase inside the
   *  tap gesture (the only reliable iOS Safari unlock) and verifies it
   *  via onstart. If questions/review are waiting, reads those instead. */
  function enableSound() {
    speechArmed.current = true;
    if (analysis?.clarifyingQuestions.length) {
      speakSpanish([
        analysis.clarifyingQuestions.length === 1 ? "Tengo una pregunta." : "Tengo preguntas.",
        ...analysis.clarifyingQuestions.map((q, i) => questionSpeech(q, i)),
      ], "questions");
    } else if (analysis) speakSpanish([reviewSpeech(analysis)], "review");
    else speakSpanish(["Sonido activado. Las preguntas se leerán en voz alta."], "sound-test");
  }
  const questionSpeech = (q: Analysis["clarifyingQuestions"][number], index?: number) => {
    const choices = q.choices?.length
      ? `Opciones: ${q.choices.map(c => c.es).join(". ")}. También puede responder hablando.`
      : "Responda hablando o escribiendo.";
    return `${index == null ? "" : `Pregunta ${index + 1}. `}${q.es} ${choices}`;
  };
  const reviewSpeech = (a: Analysis) =>
    `Revise antes de guardar. ${a.summaryEs} Si está bien, toque Guardar registro.`;

  async function refresh(asManager = role === "manager") {
    const [l, e, a] = await Promise.all([api("/api/logs"), api("/api/equipment"), api("/api/alerts")]);
    setLogs(l.logs); setEquipment(e.equipment); setAlertsData(a.alerts);
    if (asManager) setWorkers((await api("/api/workers")).workers);
  }
  useEffect(() => { (async () => {
    try {
      const s = await api("/api/session");
      setMode(s.mode); setManagerPinSet(s.managerPinSet);
      setTranscriptionConfigured(Boolean(s.voiceTranscriptionConfigured));
      if (s.mode === "demo") {
        setLogs(load("ag-logs", [])); setWorkers(load("ag-workers", [])); setEquipment(load("ag-equipment", [])); setManagerPin(load("ag-manager-pin", ""));
      } else if (s.session) { // cookie session survives reloads / home-screen relaunch
        setRole(s.session.role); setMe({ name: s.session.name });
        setTab(s.session.role === "manager" ? "dash" : "new");
        await refresh(s.session.role === "manager");
      }
    } catch { setMode("demo"); setLogs(load("ag-logs", [])); setWorkers(load("ag-workers", [])); setEquipment(load("ag-equipment", [])); }
  })(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (demo) save("ag-logs", logs); }, [logs, demo]);
  useEffect(() => { if (demo) save("ag-workers", workers); }, [workers, demo]);
  useEffect(() => { if (demo) save("ag-equipment", equipment); }, [equipment, demo]);
  // Never keep talking over another screen/tab/log detail.
  useEffect(() => { stopSpeech(); stopVoiceInput(); }, [tab, role, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { stopSpeech(); stopVoiceInput(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Workers who cannot read should not have to find a button first: after the
  // tap that triggered analysis, read every clarifying question (and its tap
  // choices) in Spanish, or the review summary when there are no questions.
  useEffect(() => {
    if (!analysis || !speechArmed.current) return;
    if (analysis.clarifyingQuestions.length > 0) {
      speakSpanish([
        analysis.clarifyingQuestions.length === 1 ? "Tengo una pregunta." : "Tengo preguntas.",
        ...analysis.clarifyingQuestions.map((q, i) => questionSpeech(q, i)),
      ], "questions");
    } else {
      speakSpanish([reviewSpeech(analysis)], "review");
    }
  }, [analysis]); // eslint-disable-line react-hooks/exhaustive-deps
  // Visible listening timer for every mic (main + per-question).
  useEffect(() => {
    if (!listening && !recording) { setListenSeconds(0); return; }
    listenStartedAt.current = Date.now();
    const id = setInterval(() =>
      setListenSeconds(Math.floor((Date.now() - listenStartedAt.current) / 1000)), 250);
    return () => clearInterval(id);
  }, [listening, recording, listeningFor]);
  // Chrome loads voices asynchronously; warm the list so the first
  // read-aloud can pick a Spanish voice instead of failing silently.
  useEffect(() => {
    if (!speechSupported()) return;
    const synth = window.speechSynthesis;
    synth.getVoices();
    const warm = () => synth.getVoices();
    synth.addEventListener?.("voiceschanged", warm);
    return () => synth.removeEventListener?.("voiceschanged", warm);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const demoAlerts = useMemo(() => {
    const soon = Date.now() + 7 * 864e5;
    return logs.filter(l => l.status !== "done" && (l.urgency === "unsafe" || l.urgency === "high" ||
      (l.followUpRequired && l.followUpDate && +new Date(l.followUpDate) <= soon) ||
      (l.nextMaintenanceDate && +new Date(l.nextMaintenanceDate) <= soon)));
  }, [logs]);
  const alertLogs: LogEntry[] = demo ? demoAlerts
    : [...(alertsData?.urgent ?? []), ...(alertsData?.followUpsDue ?? [])]
        .filter((l: any, i: number, arr: any[]) => arr.findIndex(x => x.id === l.id) === i);
  const maintenanceDue: Equipment[] = demo ? [] : (alertsData?.maintenanceDue ?? []);
  const visible = logs.filter(l =>
    (filter === "all" || (filter === "mine" ? l.loggedBy === me?.name : filter === "open" ? l.status === "open" :
      filter === "urgent" ? ["high", "unsafe"].includes(l.urgency) : l.followUpRequired)) &&
    JSON.stringify(l).toLowerCase().includes(query.toLowerCase()));

  async function loginWorker() {
    setErr("");
    if (demo) {
      const w = (workers as Worker[]).find(w => w.name.toLowerCase() === name.trim().toLowerCase() && w.pin === pin);
      if (!w) return setErr("Nombre o PIN incorrecto. / Wrong name or PIN.");
      setMe({ name: w.name }); setTab("new"); return;
    }
    try {
      const d = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ role: "worker", name, pin }) });
      setMe({ name: d.session.name }); setPin(""); setTab("new"); await refresh(false);
    } catch (e: any) { setErr(e.message); }
  }
  async function loginManager() {
    setErr("");
    if (demo) {
      if (!managerPin) { if (pin.length < 4) return setErr("Create a PIN of 4+ digits."); save("ag-manager-pin", pin); setManagerPin(pin); setTab("dash"); return; }
      if (pin !== managerPin) return setErr("Wrong manager PIN.");
      setTab("dash"); return;
    }
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ role: "manager", pin, setupCode }) });
      setManagerPinSet(true); setMe({ name: "Manager" }); setPin(""); setSetupCode(""); setTab("dash"); await refresh(true);
    } catch (e: any) { setErr(e.message); }
  }
  async function logout() {
    stopSpeech(); stopVoiceInput();
    if (!demo) await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setRole("picker"); setMe(null); setTab("login"); setPin(""); setErr(""); setSelectedId(null); setLogForm(null); setEqForm(null); setNotice("");
    if (!demo) { setLogs([]); setEquipment([]); setWorkers([]); setAlertsData(null); }
  }
  async function analyze(extra = answers) {
    stopSpeech(); stopVoiceInput(); primeSpeech();
    setBusy(true); setErr("");
    try {
      const d = await api("/api/analyze", { method: "POST", body: JSON.stringify({
        text, answers: extra,
        knownEquipment: equipment.map(e => ({ id: e.id, name: e.name, type: e.type,
          ranch: e.ranch, serialNumber: e.serialNumber ?? "" })),
      }) });
      setAnalysis(d.analysis); setAnalyzeMode(d.mode);
      setAnalyzeWarning(String(d.warning ?? ""));
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  }
  function mic(): MicToggle {
    micRef.current ??= new MicToggle({
      createRecognition: () => {
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SR) throw new Error("not-supported");
        return new SR();
      },
      onState: (on, target) => { setListening(on); if (on) setListeningFor(target); },
      onResult: (target, said) => {
        if (target === "note") setText(said);
        else setAnswers(a => ({ ...a, [target]: said }));
      },
      onError: code => setErr(
        code === "not-supported"
          ? "Este navegador no soporta dictado. Use Chrome o Safari, o escriba. / Voice not supported here; use Chrome/Safari or type."
          : code === "not-allowed" || code === "service-not-allowed"
            ? "Micrófono bloqueado: permita el micrófono para esta página (candado junto a la dirección). / Microphone blocked: allow it in site settings."
            : `Error de micrófono / Microphone error: ${code}. Toque el micrófono para intentar otra vez.`),
      timeoutMs: 60_000, // forgotten sessions stop themselves after a minute
    });
    return micRef.current;
  }
  function recorder(): AudioRecorder {
    recorderRef.current ??= new AudioRecorder({
      getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      createRecorder: stream => {
        const MR = (window as any).MediaRecorder;
        if (!MR) throw new Error("recorder-not-supported");
        const mime = pickRecorderMime(t => MR.isTypeSupported?.(t));
        return new MR(stream, mime ? { mimeType: mime } : undefined);
      },
      onState: (on, target) => { setRecording(on); if (on) setListeningFor(target); },
      onBlob: (target, blob) => { void transcribeBlob(target, blob); },
      onError: code => setErr(
        /NotAllowed|Permission|mic-denied/i.test(code)
          ? "Micrófono bloqueado: permita el micrófono para esta app (iPhone: Ajustes → Safari → Micrófono; o el candado junto a la dirección). / Microphone blocked: allow it for this app (iPhone: Settings → Safari → Microphone)."
          : code === "empty-recording"
            ? "No se grabó audio. Toque el micrófono, hable y toque otra vez para parar. / No audio recorded. Tap the mic, speak, tap again to stop."
            : `Error de grabación / Recording error: ${code}. Escribir también funciona. / Typing also works.`),
      timeoutMs: 60_000,
    });
    return recorderRef.current;
  }
  async function transcribeBlob(target: string, blob: Blob) {
    setTranscribingFor(target); setErr("");
    try {
      const form = new FormData();
      form.append("file", blob, `audio.${audioExtension(blob.type)}`);
      const r = await fetch("/api/transcribe", { method: "POST", body: form });
      const d = await r.json().catch(() => ({}));
      if (r.status === 501 || d.code === "transcription_not_configured") {
        setTranscriptionConfigured(false);
        setVoiceNotice("La transcripción de voz necesita configuración (GROQ_API_KEY gratis u OPENAI_API_KEY). Por ahora escriba o toque una opción — eso sí funciona. / Voice transcription needs setup (free GROQ_API_KEY or OPENAI_API_KEY). For now type or tap a choice — those work.");
        return;
      }
      if (!r.ok) throw new Error(d.error || `Transcription failed (${r.status})`);
      const said = String(d.text ?? "").trim();
      if (!said) { setErr("No se entendió el audio. Intente otra vez o escriba. / Audio was not understood. Try again or type."); return; }
      if (target === "note") setText(said);
      else setAnswers(a => ({ ...a, [target]: said }));
    } catch (e: any) {
      setErr(`No se pudo transcribir / Could not transcribe: ${e.message}. Escribir también funciona. / Typing also works.`);
    } finally { setTranscribingFor(null); }
  }
  /** Discard any live voice input (dictation or recording) without saving. */
  function stopVoiceInput() {
    micRef.current?.stop();
    recorderRef.current?.cancel();
  }
  function toggleMic(target = "note") {
    // Tap while listening/recording ALWAYS stops — keyed off the live
    // session, not possibly-stale UI state. Recording stop transcribes.
    stopSpeech();
    // Tap during the permission/startup window must not silently cancel
    // the session that is about to start; wait for the panel instead.
    if (recorderRef.current?.isStarting) return;
    if (recorderRef.current?.recording) { recorderRef.current.finish(); return; }
    if (mic().listening) { mic().stop(); return; }
    primeSpeech(); setErr("");
    // iOS Safari + installed PWA: Web Speech recognition is unreliable
    // there, so MediaRecorder -> Whisper is the primary path. Elsewhere
    // browser dictation first, recorder as fallback when dictation is absent.
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches ||
      Boolean((navigator as any).standalone);
    const recorderPath = prefersRecorderPath({
      userAgent: navigator.userAgent, platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints, standalone });
    const hasRecorder = typeof (window as any).MediaRecorder !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia);
    const hasDictation = Boolean((window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition);
    if (hasRecorder && (recorderPath || !hasDictation)) {
      if (transcriptionConfigured === false) {
        setVoiceNotice("La transcripción de voz necesita configuración (GROQ_API_KEY gratis u OPENAI_API_KEY). Por ahora escriba o toque una opción — eso sí funciona. / Voice transcription needs setup (free GROQ_API_KEY or OPENAI_API_KEY). For now type or tap a choice — those work.");
        return;
      }
      setVoiceNotice("");
      void recorder().start(target);
      return;
    }
    mic().start(target);
  }
  async function confirmSave() {
    stopSpeech(); stopVoiceInput();
    if (!analysis) return;
    // Identity gate (mirrors the server): generic equipment or an unsettled
    // ranch never saves — the clarifying questions must be answered first.
    const identity = resolveEquipmentIdentity({
      equipment: analysis.equipment, equipmentType: analysis.equipmentType,
      ranch: analysis.ranch, serialNumber: analysis.serialNumber,
      equipmentId: analysis.equipmentId, ranchConfirmed: analysis.ranchConfirmed,
      answers, known: equipment, originalText: text,
    });
    if (!identity.complete || analysis.clarifyingQuestions.length > 0)
      return setErr("Falta identificar la máquina: diga cuál unidad es (número o serie) y en qué rancho está. / Specify which unit (number or serial) and which ranch before saving.");
    setErr("");
    try {
      if (demo) {
        const match = equipment.find(e => e.id === identity.equipmentId)
          ?? equipment.find(e => identity.serialNumber &&
              normalizeSerial(e.serialNumber ?? "") === normalizeSerial(identity.serialNumber))
          ?? findEquipmentMatch(equipment, identity.equipment, identity.ranch);
        const eqName2 = match?.name ?? (identity.serialNumber &&
            !isSpecificEquipmentName(identity.equipment)
          ? `${identity.equipment} (Serie ${identity.serialNumber})` : identity.equipment);
        const eq: Equipment = match ?? { id: crypto.randomUUID(), name: eqName2,
          type: identity.equipmentType, ranch: identity.ranch,
          serialNumber: identity.serialNumber, currentEngineHours: analysis.engineHours,
          nextMaintenanceDate: analysis.nextMaintenanceDate,
          nextMaintenanceEngineHours: analysis.nextMaintenanceEngineHours, createdAt: new Date().toISOString() };
        if (!match) setEquipment([...equipment, eq]);
        else if ((identity.serialNumber && !match.serialNumber) || (!match.ranch && identity.ranch))
          setEquipment(equipment.map(e => e.id === match.id
            ? { ...e, serialNumber: e.serialNumber || identity.serialNumber,
                ranch: e.ranch || identity.ranch } : e));
        const entry: LogEntry = { ...analysis, equipment: eq.name,
          ranch: eq.ranch || identity.ranch, serialNumber: eq.serialNumber || identity.serialNumber,
          ranchConfirmed: true,
          equipmentId: eq.id, id: crypto.randomUUID(), loggedBy: me?.name ?? "Manager",
          createdAt: new Date().toISOString(), status: analysis.parts ? "needs_parts" : "open", originalText: text };
        setLogs([entry, ...logs]);
      } else {
        await api("/api/logs", { method: "POST", body: JSON.stringify({ analysis, originalText: text }) });
        await refresh();
      }
      setText(""); setAnalysis(null); setAnswers({}); setTab(role === "manager" ? "dash" : "history");
    } catch (e: any) { setErr(e.message); }
  }
  const selected = logs.find(l => l.id === selectedId) ?? null;
  const equipmentFor = (l: LogEntry) =>
    equipment.find(e => e.id === l.equipmentId) ?? findEquipmentMatch(equipment, l.equipment, l.ranch);
  async function patchLog(id: string, patch: any) {
    if (demo) { setLogs(logs.map(x => x.id === id ? { ...x, ...patch } : x)); return; }
    await api(`/api/logs/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    await refresh();
  }
  async function saveLogForm() {
    if (!selected || !logForm) return;
    setErr("");
    try {
      const numOrNull = (v: any) => v === "" || v == null ? null : Number(v);
      await patchLog(selected.id, { ...logForm,
        engineHours: numOrNull(logForm.engineHours), laborHours: numOrNull(logForm.laborHours),
        nextMaintenanceEngineHours: numOrNull(logForm.nextMaintenanceEngineHours),
        canRun: logForm.canRun === "" ? null : logForm.canRun === "true" });
      setLogForm(null); setNotice("Log saved.");
    } catch (e: any) { setErr(e.message); }
  }
  async function saveEquipmentForm() {
    if (!eqForm?.id) return;
    setErr("");
    const numOrNull = (v: any) => v === "" || v == null ? null : Number(v);
    if (!isSpecificEquipmentName(eqForm.name, eqForm.serialNumber ?? ""))
      return setErr("Equipment name is too generic: add a unit number (e.g. Tractor 3) or a serial/unit ID.");
    const body = { name: eqForm.name.trim(), type: eqForm.type, ranch: eqForm.ranch,
      serialNumber: (eqForm.serialNumber ?? "").trim(),
      currentEngineHours: numOrNull(eqForm.currentEngineHours),
      nextMaintenanceDate: eqForm.nextMaintenanceDate,
      nextMaintenanceEngineHours: numOrNull(eqForm.nextMaintenanceEngineHours) };
    try {
      if (demo) {
        setEquipment(equipment.map(e => e.id === eqForm.id ? { ...e, ...body } : e));
        setLogs(logs.map(l => l.equipmentId === eqForm.id
          ? { ...l, equipment: body.name, equipmentType: body.type, ranch: body.ranch,
              serialNumber: body.serialNumber } : l));
      } else {
        await api(`/api/equipment/${eqForm.id}`, { method: "PATCH", body: JSON.stringify(body) });
        await refresh();
      }
      setEqForm(null); setNotice(`Equipment saved: ${body.name}`);
    } catch (e: any) { setErr(e.message); }
  }
  async function mergeEquipment(keep: Equipment, dup: Equipment) {
    setErr("");
    try {
      if (demo) {
        setLogs(logs.map(l => l.equipmentId === dup.id
          ? { ...l, equipmentId: keep.id, equipment: keep.name, ranch: keep.ranch || l.ranch } : l));
        setEquipment(equipment.filter(e => e.id !== dup.id));
      } else {
        const d = await api("/api/equipment/merge", { method: "POST",
          body: JSON.stringify({ keepId: keep.id, mergeId: dup.id }) });
        await refresh();
        setNotice(`Merged "${dup.name}" into "${keep.name}" (${d.logsMoved} log(s) moved).`);
        return;
      }
      setNotice(`Merged "${dup.name}" into "${keep.name}".`);
    } catch (e: any) { setErr(e.message); }
  }
  async function enrollWorker() {
    if (!name.trim() || pin.length < 4) return setErr("Worker name + PIN of 4+ digits required.");
    setErr("");
    try {
      if (demo) setWorkers([...workers, { id: crypto.randomUUID(), name: name.trim(), pin }]);
      else { await api("/api/workers", { method: "POST", body: JSON.stringify({ name: name.trim(), pin }) }); await refresh(); }
      setName(""); setPin("");
    } catch (e: any) { setErr(e.message); }
  }
  async function removeWorker(w: any) {
    try {
      if (demo) setWorkers(workers.filter(x => x.id !== w.id));
      else { await api(`/api/workers/${w.id}`, { method: "DELETE" }); await refresh(); }
    } catch (e: any) { setErr(e.message); }
  }
  async function addEquipment() {
    if (!eqName.trim()) return setErr("Equipment name required.");
    if (!isSpecificEquipmentName(eqName, eqSerial))
      return setErr("Equipment name is too generic: add a unit number (e.g. Tractor 3) or a serial/unit ID.");
    setErr(""); setNotice("");
    const match = findEquipmentMatch(equipment, eqName, eqRanch);
    if (match) { // never double-log: open the existing record for editing instead
      setNotice(`"${eqName.trim()}" already exists as "${match.name}"${match.ranch ? ` · ${match.ranch}` : ""} — editing that record instead of creating a duplicate.`);
      setEqForm({ ...match }); setEqName(""); return;
    }
    try {
      if (demo) setEquipment([...equipment, { id: crypto.randomUUID(), name: eqName.trim(),
        type: eqType, ranch: eqRanch, serialNumber: eqSerial.trim(),
        currentEngineHours: null, nextMaintenanceDate: "",
        nextMaintenanceEngineHours: null, createdAt: new Date().toISOString() }]);
      else {
        const d = await api("/api/equipment", { method: "POST",
          body: JSON.stringify({ name: eqName.trim(), type: eqType, ranch: eqRanch,
            serialNumber: eqSerial.trim() }) });
        if (d.deduplicated) setNotice(`Already existed as "${d.equipment.name}" — no duplicate created.`);
        await refresh();
      }
      setEqName(""); setEqType(""); setEqRanch(""); setEqSerial("");
    } catch (e: any) { setErr(e.message); }
  }
  function downloadCsv() {
    const cols = ["createdAt","loggedBy","equipment","equipmentType","ranch","serialNumber","urgency","status","summaryEn","summaryEs","location","actionEn","parts","canRun","followUpRequired","followUpDate","nextMaintenanceDate","nextMaintenanceEngineHours","engineHours","laborHours"] as const;
    const csv = [cols.join(","), ...logs.map(l => cols.map(c => `"${String((l as any)[c] ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "maintenance-logs.csv"; a.click();
  }

  const demoBanner = demo && <div className="card" style={{ borderColor: "#e5484d" }}>
    <strong>🧪 Demo mode / Modo demo:</strong> no Supabase configured, so data stays in this
    browser only (localStorage) and is not shared between devices. / Sin Supabase: los datos
    se quedan solo en este navegador.</div>;

  // List rows are just summaries: click one to open the whole log.
  // No status-tagging buttons here (Avery: they added no value).
  const logCard = (l: LogEntry, en: boolean) => (
    <div className="card clickable" key={l.id} role="button" tabIndex={0}
      onClick={() => { setSelectedId(l.id); setLogForm(null); setNotice(""); }}
      onKeyDown={e => e.key === "Enter" && setSelectedId(l.id)}>
      <div className="row" style={{ alignItems: "baseline" }}>
        <h3 style={{ margin: 0, flex: 3 }}>{l.equipment || "—"}{l.ranch ? ` · ${l.ranch}` : ""}</h3>
        {["high", "unsafe"].includes(l.urgency) && <span className="badge urgent">{l.urgency}</span>}
        {l.status === "done" && <span className="badge">✓ {en ? "done" : "terminado"}</span>}
        <span className="muted" style={{ flex: "0 0 auto" }}>{en ? "View ›" : "Ver ›"}</span>
      </div>
      <p style={{ margin: "6px 0 0" }}>{en ? l.summaryEn : l.summaryEs}</p>
      <p className="muted" style={{ margin: "4px 0 0" }}>{new Date(l.createdAt).toLocaleString()} · {en ? "Logged by" : "Registrado por"}: {l.loggedBy}
        {l.followUpRequired && ` · ${en ? "follow-up" : "seguimiento"} ${l.followUpDate || ""}`}</p>
    </div>);

  const field = (label: string, value: any) => value === "" || value == null ? null : (
    <div key={label}><div className="muted">{label}</div><div>{String(value)}</div></div>);
  const yesNo = (v: boolean | null, en: boolean) => v == null ? "" : v ? (en ? "Yes" : "Sí") : "No";

  const equipmentForm = eqForm && (
    <div className="card" style={{ borderColor: "#e5484d" }}>
      <h3 style={{ marginTop: 0 }}>Edit equipment</h3>
      <div className="formGrid">
        <div><label>Name</label><input value={eqForm.name} onChange={e => setEqForm({ ...eqForm, name: e.target.value })} /></div>
        <div><label>Type</label><input value={eqForm.type} onChange={e => setEqForm({ ...eqForm, type: e.target.value })} placeholder="tractor, pump…" /></div>
        <div><label>Ranch</label><input value={eqForm.ranch} onChange={e => setEqForm({ ...eqForm, ranch: e.target.value })} /></div>
        <div><label>Serial / unit ID</label><input value={eqForm.serialNumber ?? ""} onChange={e => setEqForm({ ...eqForm, serialNumber: e.target.value })} placeholder="e.g. JD-4520" /></div>
        <div><label>Current engine hours</label><input type="number" value={eqForm.currentEngineHours ?? ""} onChange={e => setEqForm({ ...eqForm, currentEngineHours: e.target.value })} /></div>
        <div><label>Next maintenance date</label><input type="date" value={eqForm.nextMaintenanceDate ?? ""} onChange={e => setEqForm({ ...eqForm, nextMaintenanceDate: e.target.value })} /></div>
        <div><label>Next maintenance @ engine hours</label><input type="number" value={eqForm.nextMaintenanceEngineHours ?? ""} onChange={e => setEqForm({ ...eqForm, nextMaintenanceEngineHours: e.target.value })} /></div>
      </div>
      <div className="row"><button onClick={saveEquipmentForm}>Save equipment</button>
      <button className="secondary" onClick={() => setEqForm(null)}>Cancel</button></div>
      <p className="muted">Renaming updates this machine everywhere. If the new name matches another
        machine ("Tractor 3" vs "tractor #3"), saving is blocked and you merge them instead.</p>
    </div>);

  const logDetail = (l: LogEntry, en: boolean) => {
    const eq = equipmentFor(l);
    const history = eq ? logs.filter(x => x.id !== l.id &&
      (x.equipmentId === eq.id || normalizeEquipmentName(x.equipment) === normalizeEquipmentName(eq.name))) : [];
    return <div>
      <button className="secondary" onClick={() => { setSelectedId(null); setLogForm(null); }}>
        ‹ {en ? "Back to list" : "Volver"}</button>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{l.equipment || "—"}{l.ranch ? ` · ${l.ranch}` : ""}</h2>
        <p className="muted">{new Date(l.createdAt).toLocaleString()} · {en ? "Logged by" : "Registrado por"}: {l.loggedBy}
          {l.status === "done" ? ` · ✓ ${en ? "done" : "terminado"}` : ""}</p>
        <p><strong>EN:</strong> {l.summaryEn}</p>
        <p><strong>ES:</strong> {l.summaryEs}</p>
        <div className="detailGrid">
          {field(en ? "Problem (EN)" : "Problema (EN)", l.problemEn)}
          {field(en ? "Problem (ES)" : "Problema (ES)", l.problemEs)}
          {field(en ? "Action taken (EN)" : "Acción (EN)", l.actionEn)}
          {field(en ? "Action taken (ES)" : "Acción (ES)", l.actionEs)}
          {field(en ? "Equipment type" : "Tipo de equipo", l.equipmentType)}
          {field(en ? "Serial / unit ID" : "Serie / ID de unidad", l.serialNumber || eq?.serialNumber)}
          {field(en ? "Location" : "Ubicación", l.location)}
          {field(en ? "Urgency" : "Urgencia", l.urgency)}
          {field(en ? "Can it keep running?" : "¿Puede seguir?", yesNo(l.canRun, en))}
          {field(en ? "Parts used / needed" : "Partes", l.parts)}
          {field(en ? "Engine hours" : "Horas del motor", l.engineHours)}
          {field(en ? "Labor hours" : "Horas de trabajo", l.laborHours)}
          {field(en ? "Follow-up required" : "Seguimiento", l.followUpRequired ? (en ? "Yes" : "Sí") : "")}
          {field(en ? "Follow-up date" : "Fecha de seguimiento", l.followUpDate)}
          {field(en ? "Follow-up note" : "Nota de seguimiento", l.followUpNote)}
          {field(en ? "Standard maintenance" : "Mantenimiento estándar", l.isStandardMaintenance ? (en ? "Yes" : "Sí") : "")}
          {field(en ? "Next maintenance" : "Próximo mantenimiento", l.nextMaintenanceDate)}
          {field(en ? "Next maintenance @ hours" : "Próximo @ horas", l.nextMaintenanceEngineHours)}
        </div>
        {l.originalText && <><h3>{en ? "Original note" : "Nota original"}</h3>
          <p className="muted" style={{ whiteSpace: "pre-wrap" }}>“{l.originalText}”</p></>}
        {en && !logForm && <div className="row">
          <button onClick={() => setLogForm({ ...l, canRun: l.canRun == null ? "" : String(l.canRun) })}>Edit log</button>
          {eq && <button className="secondary" onClick={() => setEqForm({ ...eq })}>Edit equipment</button>}
          <button className="secondary" onClick={async () => {
            try { await patchLog(l.id, { status: l.status === "done" ? "open" : "done" }); }
            catch (e: any) { setErr(e.message); } }}>
            {l.status === "done" ? "Reopen" : "Mark done"}</button>
        </div>}
      </div>
      {en && logForm && <div className="card" style={{ borderColor: "#e5484d" }}>
        <h3 style={{ marginTop: 0 }}>Edit log</h3>
        <div className="formGrid">
          {[["equipment", "Equipment"], ["equipmentType", "Type"], ["ranch", "Ranch"], ["location", "Location"],
            ["summaryEn", "Summary (EN)"], ["summaryEs", "Summary (ES)"],
            ["problemEn", "Problem (EN)"], ["problemEs", "Problem (ES)"],
            ["actionEn", "Action (EN)"], ["actionEs", "Action (ES)"], ["parts", "Parts"],
            ["followUpNote", "Follow-up note"]].map(([k, label]) =>
            <div key={k}><label>{label}</label>
              <input value={logForm[k] ?? ""} onChange={e => setLogForm({ ...logForm, [k]: e.target.value })} /></div>)}
          <div><label>Urgency</label><select value={logForm.urgency}
            onChange={e => setLogForm({ ...logForm, urgency: e.target.value })}>
            {["low", "normal", "high", "unsafe"].map(u => <option key={u}>{u}</option>)}</select></div>
          <div><label>Can it keep running?</label><select value={logForm.canRun}
            onChange={e => setLogForm({ ...logForm, canRun: e.target.value })}>
            <option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option></select></div>
          <div><label>Engine hours</label><input type="number" value={logForm.engineHours ?? ""}
            onChange={e => setLogForm({ ...logForm, engineHours: e.target.value })} /></div>
          <div><label>Labor hours</label><input type="number" value={logForm.laborHours ?? ""}
            onChange={e => setLogForm({ ...logForm, laborHours: e.target.value })} /></div>
          <div><label>Follow-up date</label><input type="date" value={logForm.followUpDate ?? ""}
            onChange={e => setLogForm({ ...logForm, followUpDate: e.target.value,
              followUpRequired: Boolean(e.target.value) || logForm.followUpRequired })} /></div>
          <div><label>Next maintenance date</label><input type="date" value={logForm.nextMaintenanceDate ?? ""}
            onChange={e => setLogForm({ ...logForm, nextMaintenanceDate: e.target.value })} /></div>
          <div><label>Next maintenance @ hours</label><input type="number" value={logForm.nextMaintenanceEngineHours ?? ""}
            onChange={e => setLogForm({ ...logForm, nextMaintenanceEngineHours: e.target.value })} /></div>
        </div>
        <label style={{ display: "block", margin: "8px 0" }}>
          <input type="checkbox" style={{ width: "auto", marginRight: 8 }} checked={Boolean(logForm.followUpRequired)}
            onChange={e => setLogForm({ ...logForm, followUpRequired: e.target.checked })} />Follow-up required</label>
        <div className="row"><button onClick={saveLogForm}>Save log</button>
        <button className="secondary" onClick={() => setLogForm(null)}>Cancel</button></div>
      </div>}
      {en && equipmentForm}
      {history.length > 0 && <><h2>{en ? `Other logs for ${eq!.name}` : `Otros registros de ${eq!.name}`}</h2>
        {history.map(x => logCard(x, en))}</>}
    </div>;
  };

  const fmtTimer = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  /** Unmistakable listening state for EVERY mic: pulsing red panel,
      animated waveform, elapsed timer, tap-to-stop instruction, and a
      live transcript preview. */
  const listeningPanel = (en: boolean, transcript: string, isRecording = false) => (
    <div className="listeningPanel" role="status" aria-live="polite">
      <div className="waveform" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map(i =>
          <span key={i} style={{ animationDelay: `${i * 0.12}s` }} />)}
      </div>
      <div className="listeningText">
        <strong>🔴 {isRecording
          ? (en ? "Recording… tap the mic again to stop and transcribe"
             : "Grabando… toque el micrófono otra vez para parar y transcribir")
          : (en ? "Listening… tap the mic again to stop"
             : "Escuchando… toque el micrófono otra vez para parar")}</strong>
        <span className="listenTimer">{fmtTimer(listenSeconds)} / 1:00</span>
      </div>
      <p className="transcriptPreview">
        {transcript.trim() || (isRecording
          ? (en ? "Speak now — transcription appears after you stop…"
             : "Hable ahora — la transcripción aparece al parar…")
          : (en ? "Speak now — your words will appear here…"
             : "Hable ahora — sus palabras aparecerán aquí…"))}
      </p>
    </div>);

  const newLog = (en: boolean) => (
    <div className="card">
      <h2>{en ? "New log" : "Nuevo registro"}</h2>
      <p className="muted">{en ? "Speak or type in Spanish. The agent asks clarifying questions when something is missing."
        : "Hable o escriba en español. Si falta información, la app pregunta."}</p>
      <button type="button" disabled={transcribingFor === "note"}
        className={`mic ${(listening || recording) && listeningFor === "note" ? "listening" : ""}`}
        onClick={() => toggleMic("note")}
        aria-pressed={(listening || recording) && listeningFor === "note"}
        aria-label={(listening || recording) ? (en ? "Stop microphone" : "Parar el micrófono") : "Micrófono"}>
        {transcribingFor === "note" ? "⏳"
          : (listening || recording) && listeningFor === "note" ? "⏹" : "🎙️"}</button>
      {(listening || recording) && listeningFor === "note" &&
        listeningPanel(en, text, recording)}
      {transcribingFor === "note" &&
        <p className="listeningNote" role="status">⏳ {en ? "Transcribing…" : "Transcribiendo…"}</p>}
      <div className="soundRow">
        <button type="button" className={soundOn ? "secondary" : ""}
          onClick={enableSound} aria-pressed={soundOn}>
          {soundOn ? (en ? "🔊 Sound on — tap to hear again" : "🔊 Sonido activado — toque para escuchar")
            : (en ? "🔊 Turn sound on (read questions aloud)" : "🔊 Activar sonido (leer preguntas en voz alta)")}
        </button>
        {speakingKey && <button type="button" className="secondary" onClick={stopSpeech}>
          ⏹ {en ? "Stop reading" : "Detener lectura"}</button>}
      </div>
      {speechError && <p className="error" role="alert">{speechError}</p>}
      {voiceNotice && <p className="notice" role="status">{voiceNotice}</p>}
      {err && <p className="error">{err}</p>}
      <label>{en ? "Note (Spanish is fine)" : "Nota (en español está bien)"}</label>
      <textarea rows={4} value={text} onChange={e => setText(e.target.value)}
        placeholder="Ej.: La bomba 2 está haciendo un ruido raro, tiene 1,800 horas del motor…" />
      <button disabled={!text.trim() || busy} onClick={() => analyze()}>{busy ? "…" : en ? "Analyze" : "Analizar"}</button>
      {analysis && <>
        {analyzeMode === "demo" && <p className="error" role="alert">
          ⚠️ Demo analysis — rule-based, not full translation.
          {analyzeWarning ? ` AI provider failed: ${analyzeWarning}` : " No AI key configured."}
        </p>}
        {analyzeMode && analyzeMode !== "demo" && analyzeWarning &&
          <p className="notice" role="status">AI analysis recovered via fallback. {analyzeWarning}</p>}
        {analysis.clarifyingQuestions.length > 0 ? <>
          <h3>{en ? "Clarifying questions" : "Preguntas"}</h3>
          {analysis.clarifyingQuestions.map((q, i) => {
            const isSpeaking = speakingKey === q.field || speakingKey === "questions";
            const isListening = (listening || recording) && listeningFor === q.field;
            const isTranscribing = transcribingFor === q.field;
            return <div key={q.field} className={`question ${isListening ? "listeningQuestion" : ""}`}>
            <div className="questionHead">
              <label>{en ? q.en : q.es} <span className="muted">{en ? q.es : q.en}</span></label>
              <button type="button" className="secondary speaker"
                aria-label={isSpeaking ? "Detener lectura / Stop reading" : "Escuchar pregunta / Listen to question"}
                aria-pressed={isSpeaking}
                onClick={() => isSpeaking ? stopSpeech() : speakSpanish([questionSpeech(q, i)], q.field)}>
                {isSpeaking ? "⏹ Detener" : "🔊 Escuchar"}
              </button>
            </div>
            {q.choices?.length > 0 && <div className="chips">
              {q.choices.map(c => <button key={c.value} type="button" disabled={busy}
                className={`chip ${answers[q.field] === c.value ? "selected" : ""}`}
                onClick={() => { stopSpeech(); const next = { ...answers, [q.field]: c.value }; setAnswers(next); analyze(next); }}>
                {en ? c.en : c.es}<small>{en ? c.es : c.en}</small>
              </button>)}
            </div>}
            <div className="answerRow">
              <input value={answers[q.field] ?? ""} onChange={e => { stopSpeech(); setAnswers({ ...answers, [q.field]: e.target.value }); }}
                placeholder={en ? "Or answer by voice / typing…" : "O responda hablando / escribiendo…"} />
              <button type="button" disabled={isTranscribing}
                className={`secondary micSmall ${isListening ? "listening" : ""}`}
                onClick={() => toggleMic(q.field)} aria-pressed={isListening}
                aria-label={isListening
                  ? (en ? "Stop microphone" : "Parar el micrófono")
                  : (en ? "Answer by voice" : "Responder hablando")}>
                {isTranscribing ? "⏳" : isListening ? "⏹ Parar" : (en ? "🎙️ Speak" : "🎙️ Hablar")}</button>
            </div>
            {isListening && listeningPanel(en, answers[q.field] ?? "", recording)}
            {isTranscribing &&
              <p className="listeningNote" role="status">⏳ {en ? "Transcribing…" : "Transcribiendo…"}</p>}
          </div>; })}
          <button onClick={() => { stopSpeech(); analyze(); }}>{en ? "Continue" : "Continuar"}</button>
        </> : <>
          <div className="questionHead">
            <h3>{en ? "Review before saving" : "Revise antes de guardar"}</h3>
            <button type="button" className="secondary speaker"
              aria-label={speakingKey === "review" ? "Detener lectura / Stop reading" : "Escuchar resumen / Listen to summary"}
              aria-pressed={speakingKey === "review"}
              onClick={() => speakingKey === "review" ? stopSpeech() : speakSpanish([reviewSpeech(analysis)], "review")}>
              {speakingKey === "review" ? "⏹ Detener" : "🔊 Escuchar"}
            </button>
          </div>
          <p><strong>ES:</strong> {analysis.summaryEs}</p><p><strong>EN:</strong> {analysis.summaryEn}</p>
          <p className="muted">{analysis.equipment}{analysis.serialNumber ? ` · Serie ${analysis.serialNumber}` : ""}
            {analysis.ranch ? ` · ${analysis.ranch}` : ""} · {analysis.urgency} · can run: {String(analysis.canRun)}
            {analysis.engineHours != null && ` · engine ${analysis.engineHours}h`}{analysis.laborHours != null && ` · labor ${analysis.laborHours}h`}
            {analysis.nextMaintenanceDate && ` · next ${analysis.nextMaintenanceDate}`}</p>
          <button onClick={confirmSave}>{en ? "Save log" : "Guardar registro"}</button>
        </>}
      </>}
    </div>);

  if (mode === "loading") return <main><h1>🚜 Mantenimiento</h1><p className="muted">Cargando… / Loading…</p></main>;

  if (role === "picker") return <main>
    <h1>🚜 Mantenimiento</h1>
    <p className="muted">Agriculture maintenance logs — Spanish in, structured English out.</p>
    {demoBanner}
    <div className="row">
      <button onClick={() => { setRole("worker"); setErr(""); }}>Trabajador</button>
      <button onClick={() => { setRole("manager"); setErr(""); }}>Manager</button>
    </div>
    <div className="card"><h2>📱 Instalar / Install</h2>
      <p>iPhone: abra este enlace en <strong>Safari</strong> → Compartir → <strong>Agregar a pantalla de inicio</strong>.</p>
      <p className="muted">iPhone: open this link in Safari → Share → Add to Home Screen. Android: Chrome menu → Install app.</p></div>
  </main>;

  if (role === "worker" && !me) return <main><h1>Trabajador</h1>{demoBanner}<div className="card">
    <label>Nombre</label><input value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
    <label>PIN</label><input value={pin} onChange={e => setPin(e.target.value)} inputMode="numeric" type="password" />
    {err && <p className="error">{err}</p>}
    <div className="row"><button onClick={loginWorker}>Entrar</button>
    <button className="secondary" onClick={() => setRole("picker")}>Volver</button></div>
    <p className="muted">Su manager crea su nombre y PIN. / Your manager enrolls your name + PIN.</p></div></main>;

  const managerNeedsLogin = role === "manager" && !me && tab !== "dash" && tab !== "history" && tab !== "new";
  if (managerNeedsLogin) {
    const creating = demo ? !managerPin : !managerPinSet;
    return <main><h1>Manager</h1>{demoBanner}<div className="card">
      <label>{creating ? "Create manager PIN (first time)" : "Manager PIN"}</label>
      <input value={pin} onChange={e => setPin(e.target.value)} inputMode="numeric" type="password" />
      {creating && !demo && <>
        <label>Setup code (only if MANAGER_SETUP_CODE is set)</label>
        <input value={setupCode} onChange={e => setSetupCode(e.target.value)} type="password" /></>}
      {err && <p className="error">{err}</p>}
      <div className="row"><button onClick={loginManager}>{creating ? "Create PIN & enter" : "Enter"}</button>
      <button className="secondary" onClick={() => setRole("picker")}>Back</button></div></div></main>;
  }

  const en = role === "manager";
  return <main>
    <div className="row" style={{ alignItems: "center" }}>
      <h1 style={{ flex: 3 }}>{en ? "Manager dashboard" : `Hola, ${me?.name}`}</h1>
      <button className="secondary" onClick={logout}>{en ? "Log out" : "Salir"}</button>
    </div>
    {demoBanner}
    {notice && <p className="notice">{notice}</p>}
    {err && tab !== "new" && <p className="error">{err}</p>}
    <div className="tabs">
      {en ? <>
        <button className={tab === "dash" ? "active" : ""} onClick={() => { setTab("dash"); setSelectedId(null); }}>Dashboard</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => { setTab("history"); setSelectedId(null); }}>History</button>
        <button className={tab === "new" ? "active" : ""} onClick={() => { setTab("new"); setSelectedId(null); }}>New log</button>
      </> : <>
        <button className={tab === "new" ? "active" : ""} onClick={() => { setTab("new"); setSelectedId(null); }}>Nuevo registro</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => { setTab("history"); setFilter("all"); setSelectedId(null); }}>Buscar historial</button>
        <button className={tab === "mine" ? "active" : ""} onClick={() => { setTab("mine"); setFilter("mine"); setSelectedId(null); }}>Mis registros</button>
      </>}
    </div>

    {selected ? logDetail(selected, en) : <>
    {en && tab === "dash" && <>
      <div className="card"><h2>⚠️ Needs attention ({alertLogs.length + maintenanceDue.length})</h2>
        <p className="muted">Urgent/unsafe, follow-ups due, and maintenance due within 7 days or 25 engine-hours.</p>
        {alertLogs.length === 0 && maintenanceDue.length === 0 ? <p>Nothing due. 🎉</p> : <>
          {maintenanceDue.map(e => <p key={e.id}>🔧 <strong>{e.name}</strong>{e.ranch ? ` · ${e.ranch}` : ""}
            {e.nextMaintenanceDate && ` — service due ${e.nextMaintenanceDate}`}
            {e.nextMaintenanceEngineHours != null && ` — next @ ${e.nextMaintenanceEngineHours}h (now ${e.currentEngineHours ?? "?"}h)`}{" "}<button className="secondary" style={{ padding: "4px 10px" }} onClick={() => setEqForm({ ...e })}>Edit</button></p>)}
          {alertLogs.map(l => logCard(l, true))}</>}</div>
      <div className="card"><h2>Workers</h2>
        <div className="row"><input placeholder="Name" value={name} onChange={e => setName(e.target.value)} />
        <input placeholder="PIN" value={pin} onChange={e => setPin(e.target.value)} inputMode="numeric" /></div>
        <button onClick={enrollWorker}>Enroll worker</button>
        {workers.length === 0 ? <p className="muted">No workers yet.</p> :
          workers.map(w => <div className="row" key={w.id} style={{ alignItems: "center" }}>
            <span style={{ flex: 3 }}>{w.name}{w.active === false ? " (inactive)" : ""}</span>
            <button className="secondary" onClick={() => removeWorker(w)}>Remove</button></div>)}</div>
      <div className="card"><h2>Equipment</h2>
        <div className="row"><input placeholder="Name (Tractor 3)" value={eqName} onChange={e => setEqName(e.target.value)} />
        <input placeholder="Type (tractor, pump…)" value={eqType} onChange={e => setEqType(e.target.value)} />
        <input placeholder="Ranch" value={eqRanch} onChange={e => setEqRanch(e.target.value)} />
        <input placeholder="Serial / unit ID (optional)" value={eqSerial} onChange={e => setEqSerial(e.target.value)} /></div>
        <button onClick={addEquipment}>Add equipment</button>
        <p className="muted">Equipment is also auto-created when a log names it. Name variants
          ("Tractor 3" / "tractor #3" / "Bomba dos") attach to the existing machine instead of duplicating it.</p>
        {equipment.length === 0 && <p className="muted">No equipment yet.</p>}
        {equipment.map(e => <div className="row" key={e.id} style={{ alignItems: "center" }}>
          <span style={{ flex: 3 }}><strong>{e.name}</strong>
            {e.type ? ` · ${e.type}` : ""}{e.ranch ? ` · ${e.ranch}` : ""}
            {e.serialNumber ? ` · Serie ${e.serialNumber}` : ""}
            {e.currentEngineHours != null && ` · ${e.currentEngineHours}h`}
            {e.nextMaintenanceDate && ` · next ${e.nextMaintenanceDate}`}
            {e.nextMaintenanceEngineHours != null && ` · next @ ${e.nextMaintenanceEngineHours}h`}
            <span className="muted"> · {logs.filter(l => l.equipmentId === e.id ||
              normalizeEquipmentName(l.equipment) === normalizeEquipmentName(e.name)).length} log(s)</span></span>
          <button className="secondary" onClick={() => setEqForm({ ...e })}>Edit</button></div>)}
        {equipmentForm}
        {duplicateGroups(equipment).map(group => <div key={group[0].id} className="card" style={{ borderColor: "#e5484d" }}>
          <strong>Possible duplicates:</strong> {group.map(e => `"${e.name}"${e.ranch ? ` · ${e.ranch}` : ""}`).join("  vs  ")}
          <p className="muted">Same machine logged under variant names? Keep one record and merge the rest into it — all logs move over.</p>
          <div className="row">{group.map(keep =>
            <button key={keep.id} className="secondary" onClick={async () => {
              for (const dup of group.filter(x => x.id !== keep.id)) await mergeEquipment(keep, dup);
            }}>Keep "{keep.name}"{keep.ranch ? ` · ${keep.ranch}` : ""}, merge others</button>)}</div>
        </div>)}
      </div>
      <button className="secondary" onClick={downloadCsv}>Download CSV</button>
      <h2>Recent logs</h2>{logs.slice(0, 10).map(l => logCard(l, true))}
    </>}

    {tab === "new" && newLog(en)}

    {(tab === "history" || tab === "mine") && <>
      <input placeholder={en ? "Search equipment, problem, worker…" : "Buscar máquina, problema, trabajador…"}
        value={query} onChange={e => setQuery(e.target.value)} />
      <div className="tabs">{[["all", en ? "All" : "Todos"], ["open", en ? "Open" : "Abiertos"],
        ["urgent", en ? "Urgent" : "Urgentes"], ["follow", en ? "Follow-up" : "Con seguimiento"]].map(([v, label]) =>
        <button key={v} className={filter === v ? "active" : ""} onClick={() => setFilter(v)}>{label}</button>)}</div>
      {visible.length === 0 ? <p className="muted">{en ? "No logs found." : "No se encontraron registros."}</p>
        : visible.map(l => logCard(l, en))}
    </>}
    </>}
    <div style={{ marginTop: 28, textAlign: "center" }}>
      <button className="secondary" onClick={logout}>{en ? "Log out" : "Salir"}</button>
      <p className="muted">{en ? `Signed in as ${me?.name ?? "Manager"}` : `Sesión: ${me?.name}`}</p>
    </div>
  </main>;
}
