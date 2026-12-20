"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Analysis, Equipment, LogEntry, Worker } from "@/lib/types";
import { duplicateGroups, findEquipmentMatch, normalizeEquipmentName } from "@/lib/normalize";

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
  const [text, setText] = useState(""); const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [analyzeMode, setAnalyzeMode] = useState(""); const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false); const recRef = useRef<any>(null);
  const [listeningFor, setListeningFor] = useState("note"); // "note" or a clarifying field
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const speechGeneration = useRef(0);
  const speechPrimed = useRef(false);
  const speechArmed = useRef(false); // set by a tap/mic interaction, for autoplay policies
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [logForm, setLogForm] = useState<any>(null);   // manager editing a log
  const [eqForm, setEqForm] = useState<any>(null);     // manager editing equipment
  const demo = mode === "demo";


  function stopSpeech() {
    speechGeneration.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeakingKey(null);
  }
  function primeSpeech() {
    // iOS/Safari may only allow speechSynthesis after it is first used inside
    // a user gesture. Analyze/chip/mic taps call this synchronously; the
    // later auto-read (after the analyze request returns) can then play.
    speechArmed.current = true;
    if (speechPrimed.current || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      const primer = new SpeechSynthesisUtterance(".");
      primer.lang = "es-MX"; primer.volume = 0; primer.rate = 2;
      window.speechSynthesis.resume();
      window.speechSynthesis.speak(primer);
      speechPrimed.current = true;
    } catch { /* replay button remains available */ }
  }
  function speakSpanish(parts: string[], key: string) {
    const clean = parts.map(x => x.trim()).filter(Boolean);
    if (!clean.length) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window) ||
        typeof SpeechSynthesisUtterance === "undefined") {
      setErr("Este navegador no puede leer en voz alta. / This browser cannot read aloud.");
      return;
    }
    stopSpeech();
    const generation = speechGeneration.current;
    const synth = window.speechSynthesis;
    const voices = synth.getVoices();
    const voice = voices.find(v => /^es[-_](MX|US)$/i.test(v.lang)) ||
      voices.find(v => /^es([-_]|$)/i.test(v.lang));
    setSpeakingKey(key);
    clean.forEach((part, i) => {
      const utterance = new SpeechSynthesisUtterance(part);
      utterance.lang = voice?.lang || "es-MX";
      if (voice) utterance.voice = voice;
      utterance.rate = 0.92; utterance.pitch = 1;
      const done = () => {
        if (i === clean.length - 1 && speechGeneration.current === generation) setSpeakingKey(null);
      };
      utterance.onend = done; utterance.onerror = done;
      synth.speak(utterance);
    });
    synth.resume();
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
  useEffect(() => { stopSpeech(); }, [tab, role, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopSpeech(), []); // eslint-disable-line react-hooks/exhaustive-deps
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
    stopSpeech();
    if (!demo) await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setRole("picker"); setMe(null); setTab("login"); setPin(""); setErr(""); setSelectedId(null); setLogForm(null); setEqForm(null); setNotice("");
    if (!demo) { setLogs([]); setEquipment([]); setWorkers([]); setAlertsData(null); }
  }
  async function analyze(extra = answers) {
    stopSpeech(); primeSpeech();
    setBusy(true); setErr("");
    try {
      const d = await api("/api/analyze", { method: "POST", body: JSON.stringify({ text, answers: extra }) });
      setAnalysis(d.analysis); setAnalyzeMode(d.mode);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  }
  function toggleMic(target = "note") {
    stopSpeech(); primeSpeech();
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return setErr("Este navegador no soporta dictado. Use Chrome o Safari, o escriba. / Voice not supported here; use Chrome/Safari or type.");
    if (listening) { recRef.current?.stop(); setListening(false); return; }
    const rec = new SR(); rec.lang = "es-US"; rec.interimResults = true; rec.continuous = true;
    rec.onresult = (e: any) => {
      const said = Array.from(e.results).map((r: any) => r[0].transcript).join(" ");
      if (target === "note") setText(said); else setAnswers(a => ({ ...a, [target]: said }));
    };
    rec.onerror = (e: any) => { setListening(false); setErr(e.error === "not-allowed" ? "Micrófono bloqueado: permita el micrófono para esta página (candado junto a la dirección). / Microphone blocked: allow it in site settings." : `Error de micrófono: ${e.error}`); };
    rec.onend = () => setListening(false);
    recRef.current = rec; rec.start(); setListening(true); setListeningFor(target); setErr("");
  }
  async function confirmSave() {
    stopSpeech();
    if (!analysis) return;
    setErr("");
    try {
      if (demo) {
        const match = findEquipmentMatch(equipment, analysis.equipment, analysis.ranch);
        const eq: Equipment = match ?? { id: crypto.randomUUID(), name: analysis.equipment,
          type: analysis.equipmentType, ranch: analysis.ranch, currentEngineHours: analysis.engineHours,
          nextMaintenanceDate: analysis.nextMaintenanceDate,
          nextMaintenanceEngineHours: analysis.nextMaintenanceEngineHours, createdAt: new Date().toISOString() };
        if (!match && analysis.equipment) setEquipment([...equipment, eq]);
        const entry: LogEntry = { ...analysis, equipment: eq.name, ranch: eq.ranch || analysis.ranch,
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
    const body = { name: eqForm.name.trim(), type: eqForm.type, ranch: eqForm.ranch,
      currentEngineHours: numOrNull(eqForm.currentEngineHours),
      nextMaintenanceDate: eqForm.nextMaintenanceDate,
      nextMaintenanceEngineHours: numOrNull(eqForm.nextMaintenanceEngineHours) };
    try {
      if (demo) {
        setEquipment(equipment.map(e => e.id === eqForm.id ? { ...e, ...body } : e));
        setLogs(logs.map(l => l.equipmentId === eqForm.id
          ? { ...l, equipment: body.name, equipmentType: body.type, ranch: body.ranch } : l));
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
    setErr(""); setNotice("");
    const match = findEquipmentMatch(equipment, eqName, eqRanch);
    if (match) { // never double-log: open the existing record for editing instead
      setNotice(`"${eqName.trim()}" already exists as "${match.name}"${match.ranch ? ` · ${match.ranch}` : ""} — editing that record instead of creating a duplicate.`);
      setEqForm({ ...match }); setEqName(""); return;
    }
    try {
      if (demo) setEquipment([...equipment, { id: crypto.randomUUID(), name: eqName.trim(),
        type: eqType, ranch: eqRanch, currentEngineHours: null, nextMaintenanceDate: "",
        nextMaintenanceEngineHours: null, createdAt: new Date().toISOString() }]);
      else {
        const d = await api("/api/equipment", { method: "POST",
          body: JSON.stringify({ name: eqName.trim(), type: eqType, ranch: eqRanch }) });
        if (d.deduplicated) setNotice(`Already existed as "${d.equipment.name}" — no duplicate created.`);
        await refresh();
      }
      setEqName(""); setEqType(""); setEqRanch("");
    } catch (e: any) { setErr(e.message); }
  }
  function downloadCsv() {
    const cols = ["createdAt","loggedBy","equipment","equipmentType","ranch","urgency","status","summaryEn","summaryEs","location","actionEn","parts","canRun","followUpRequired","followUpDate","nextMaintenanceDate","nextMaintenanceEngineHours","engineHours","laborHours"] as const;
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

  const newLog = (en: boolean) => (
    <div className="card">
      <h2>{en ? "New log" : "Nuevo registro"}</h2>
      <p className="muted">{en ? "Speak or type in Spanish. The agent asks clarifying questions when something is missing."
        : "Hable o escriba en español. Si falta información, la app pregunta."}</p>
      <button className={`mic ${listening && listeningFor === "note" ? "listening" : ""}`} onClick={() => toggleMic("note")} aria-label="Micrófono">🎙️</button>
      {err && <p className="error">{err}</p>}
      <label>{en ? "Note (Spanish is fine)" : "Nota (en español está bien)"}</label>
      <textarea rows={4} value={text} onChange={e => setText(e.target.value)}
        placeholder="Ej.: La bomba 2 está haciendo un ruido raro, tiene 1,800 horas del motor…" />
      <button disabled={!text.trim() || busy} onClick={() => analyze()}>{busy ? "…" : en ? "Analyze" : "Analizar"}</button>
      {analysis && <>
        {analyzeMode === "demo" && <p className="muted">Demo analysis (no OPENAI_API_KEY): rule-based, not full translation.</p>}
        {analysis.clarifyingQuestions.length > 0 ? <>
          <h3>{en ? "Clarifying questions" : "Preguntas"}</h3>
          {analysis.clarifyingQuestions.map((q, i) => {
            const isSpeaking = speakingKey === q.field || speakingKey === "questions";
            return <div key={q.field} className="question">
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
              <button type="button" className={`secondary micSmall ${listening && listeningFor === q.field ? "listening" : ""}`}
                onClick={() => toggleMic(q.field)} aria-label={en ? "Answer by voice" : "Responder hablando"}>🎙️</button>
            </div>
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
          <p className="muted">{analysis.equipment} · {analysis.urgency} · can run: {String(analysis.canRun)}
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
        <input placeholder="Ranch" value={eqRanch} onChange={e => setEqRanch(e.target.value)} /></div>
        <button onClick={addEquipment}>Add equipment</button>
        <p className="muted">Equipment is also auto-created when a log names it. Name variants
          ("Tractor 3" / "tractor #3" / "Bomba dos") attach to the existing machine instead of duplicating it.</p>
        {equipment.length === 0 && <p className="muted">No equipment yet.</p>}
        {equipment.map(e => <div className="row" key={e.id} style={{ alignItems: "center" }}>
          <span style={{ flex: 3 }}><strong>{e.name}</strong>
            {e.type ? ` · ${e.type}` : ""}{e.ranch ? ` · ${e.ranch}` : ""}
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
