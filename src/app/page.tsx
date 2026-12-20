"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Analysis, Equipment, LogEntry, Worker } from "@/lib/types";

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
  const demo = mode === "demo";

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
        setLogs(load("ag-logs", [])); setWorkers(load("ag-workers", [])); setManagerPin(load("ag-manager-pin", ""));
      } else if (s.session) { // cookie session survives reloads / home-screen relaunch
        setRole(s.session.role); setMe({ name: s.session.name });
        setTab(s.session.role === "manager" ? "dash" : "new");
        await refresh(s.session.role === "manager");
      }
    } catch { setMode("demo"); setLogs(load("ag-logs", [])); setWorkers(load("ag-workers", [])); }
  })(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (demo) save("ag-logs", logs); }, [logs, demo]);
  useEffect(() => { if (demo) save("ag-workers", workers); }, [workers, demo]);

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
  async function switchRole() {
    if (!demo) await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    setRole("picker"); setMe(null); setTab("login"); setPin(""); setErr("");
    if (!demo) { setLogs([]); setEquipment([]); setWorkers([]); setAlertsData(null); }
  }
  async function analyze(extra = answers) {
    setBusy(true); setErr("");
    try {
      const d = await api("/api/analyze", { method: "POST", body: JSON.stringify({ text, answers: extra }) });
      setAnalysis(d.analysis); setAnalyzeMode(d.mode);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  }
  function toggleMic(target = "note") {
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
    if (!analysis) return;
    setErr("");
    try {
      if (demo) {
        const entry: LogEntry = { ...analysis, id: crypto.randomUUID(), loggedBy: me?.name ?? "Manager",
          createdAt: new Date().toISOString(), status: analysis.parts ? "needs_parts" : "open", originalText: text };
        setLogs([entry, ...logs]);
      } else {
        await api("/api/logs", { method: "POST", body: JSON.stringify({ analysis, originalText: text }) });
        await refresh();
      }
      setText(""); setAnalysis(null); setAnswers({}); setTab(role === "manager" ? "dash" : "history");
    } catch (e: any) { setErr(e.message); }
  }
  async function setStatus(l: LogEntry, status: LogEntry["status"]) {
    if (demo) { setLogs(logs.map(x => x.id === l.id ? { ...x, status } : x)); return; }
    try { await api(`/api/logs/${l.id}`, { method: "PATCH", body: JSON.stringify({ status }) }); await refresh(); }
    catch (e: any) { setErr(e.message); }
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
    setErr("");
    try {
      await api("/api/equipment", { method: "POST", body: JSON.stringify({ name: eqName.trim(), type: eqType, ranch: eqRanch }) });
      setEqName(""); setEqType(""); setEqRanch(""); await refresh();
    } catch (e: any) { setErr(e.message); }
  }
  function downloadCsv() {
    const cols = ["createdAt","loggedBy","equipment","equipmentType","ranch","urgency","status","summaryEn","summaryEs","location","actionEn","parts","canRun","followUpRequired","followUpDate","nextMaintenanceDate","nextMaintenanceEngineHours","engineHours","laborHours"] as const;
    const csv = [cols.join(","), ...logs.map(l => cols.map(c => `"${String((l as any)[c] ?? "").replaceAll('"', '""')}"`).join(","))].join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "maintenance-logs.csv"; a.click();
  }

  const demoBanner = demo && <div className="card" style={{ borderColor: "#b45309" }}>
    <strong>🧪 Demo mode / Modo demo:</strong> no Supabase configured, so data stays in this
    browser only (localStorage) and is not shared between devices. / Sin Supabase: los datos
    se quedan solo en este navegador.</div>;

  const logCard = (l: LogEntry, en: boolean) => (
    <div className="card" key={l.id}>
      <span className={`badge ${["high","unsafe"].includes(l.urgency) ? "urgent" : ""}`}>{l.urgency}</span>
      <span className="badge">{l.status}</span>{l.followUpRequired && <span className="badge warn">follow-up {l.followUpDate}</span>}
      <h3 style={{ margin: "8px 0 4px" }}>{l.equipment || "—"}{l.ranch ? ` · ${l.ranch}` : ""}</h3>
      <p style={{ margin: 0 }}>{en ? l.summaryEn : l.summaryEs}</p>
      <p className="muted">{new Date(l.createdAt).toLocaleString()} · {en ? "Logged by" : "Registrado por"}: {l.loggedBy}
        {l.engineHours != null && ` · engine ${l.engineHours}h`}{l.laborHours != null && ` · labor ${l.laborHours}h`}
        {l.nextMaintenanceDate && ` · next service ${l.nextMaintenanceDate}`}
        {l.nextMaintenanceEngineHours != null && ` · next @ ${l.nextMaintenanceEngineHours}h`}</p>
      {role === "manager" && <div className="row">
        {(["open","needs_parts","done"] as const).map(s =>
          <button key={s} className="secondary" onClick={() => setStatus(l, s)}>{s}</button>)}
      </div>}
    </div>);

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
          {analysis.clarifyingQuestions.map(q => <div key={q.field} className="question">
            <label>{en ? q.en : q.es} <span className="muted">{en ? q.es : q.en}</span></label>
            {q.choices?.length > 0 && <div className="chips">
              {q.choices.map(c => <button key={c.value} type="button" disabled={busy}
                className={`chip ${answers[q.field] === c.value ? "selected" : ""}`}
                onClick={() => { const next = { ...answers, [q.field]: c.value }; setAnswers(next); analyze(next); }}>
                {en ? c.en : c.es}<small>{en ? c.es : c.en}</small>
              </button>)}
            </div>}
            <div className="answerRow">
              <input value={answers[q.field] ?? ""} onChange={e => setAnswers({ ...answers, [q.field]: e.target.value })}
                placeholder={en ? "Or answer by voice / typing…" : "O responda hablando / escribiendo…"} />
              <button type="button" className={`secondary micSmall ${listening && listeningFor === q.field ? "listening" : ""}`}
                onClick={() => toggleMic(q.field)} aria-label={en ? "Answer by voice" : "Responder hablando"}>🎙️</button>
            </div>
          </div>)}
          <button onClick={() => analyze()}>{en ? "Continue" : "Continuar"}</button>
        </> : <>
          <h3>{en ? "Review before saving" : "Revise antes de guardar"}</h3>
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
      <button className="secondary" onClick={switchRole}>{en ? "Log out / switch" : "Salir / cambiar"}</button>
    </div>
    {demoBanner}
    {err && tab !== "new" && <p className="error">{err}</p>}
    <div className="tabs">
      {en ? <>
        <button className={tab === "dash" ? "active" : ""} onClick={() => setTab("dash")}>Dashboard</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>History</button>
        <button className={tab === "new" ? "active" : ""} onClick={() => setTab("new")}>New log</button>
      </> : <>
        <button className={tab === "new" ? "active" : ""} onClick={() => setTab("new")}>Nuevo registro</button>
        <button className={tab === "history" ? "active" : ""} onClick={() => { setTab("history"); setFilter("all"); }}>Buscar historial</button>
        <button className={tab === "mine" ? "active" : ""} onClick={() => { setTab("mine"); setFilter("mine"); }}>Mis registros</button>
      </>}
    </div>

    {en && tab === "dash" && <>
      <div className="card"><h2>⚠️ Needs attention ({alertLogs.length + maintenanceDue.length})</h2>
        <p className="muted">Urgent/unsafe, follow-ups due, and maintenance due within 7 days or 25 engine-hours.</p>
        {alertLogs.length === 0 && maintenanceDue.length === 0 ? <p>Nothing due. 🎉</p> : <>
          {maintenanceDue.map(e => <p key={e.id}>🔧 <strong>{e.name}</strong>{e.ranch ? ` · ${e.ranch}` : ""}
            {e.nextMaintenanceDate && ` — service due ${e.nextMaintenanceDate}`}
            {e.nextMaintenanceEngineHours != null && ` — next @ ${e.nextMaintenanceEngineHours}h (now ${e.currentEngineHours ?? "?"}h)`}</p>)}
          {alertLogs.map(l => logCard(l, true))}</>}</div>
      <div className="card"><h2>Workers</h2>
        <div className="row"><input placeholder="Name" value={name} onChange={e => setName(e.target.value)} />
        <input placeholder="PIN" value={pin} onChange={e => setPin(e.target.value)} inputMode="numeric" /></div>
        <button onClick={enrollWorker}>Enroll worker</button>
        {workers.length === 0 ? <p className="muted">No workers yet.</p> :
          workers.map(w => <div className="row" key={w.id} style={{ alignItems: "center" }}>
            <span style={{ flex: 3 }}>{w.name}{w.active === false ? " (inactive)" : ""}</span>
            <button className="secondary" onClick={() => removeWorker(w)}>Remove</button></div>)}</div>
      {!demo && <div className="card"><h2>Equipment</h2>
        <div className="row"><input placeholder="Name (Tractor 3)" value={eqName} onChange={e => setEqName(e.target.value)} />
        <input placeholder="Type (tractor, pump…)" value={eqType} onChange={e => setEqType(e.target.value)} />
        <input placeholder="Ranch" value={eqRanch} onChange={e => setEqRanch(e.target.value)} /></div>
        <button onClick={addEquipment}>Add equipment</button>
        <p className="muted">Equipment is also auto-created when a log names it.</p>
        {equipment.map(e => <p key={e.id} style={{ margin: "4px 0" }}><strong>{e.name}</strong>
          {e.type ? ` · ${e.type}` : ""}{e.ranch ? ` · ${e.ranch}` : ""}
          {e.currentEngineHours != null && ` · ${e.currentEngineHours}h`}
          {e.nextMaintenanceDate && ` · next ${e.nextMaintenanceDate}`}
          {e.nextMaintenanceEngineHours != null && ` · next @ ${e.nextMaintenanceEngineHours}h`}</p>)}</div>}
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
  </main>;
}
