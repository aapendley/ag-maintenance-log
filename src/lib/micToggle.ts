/** Reliable microphone toggle controller.
 *
 * Browser SpeechRecognition is race-prone: stop() is async, onend/onerror
 * can arrive late (or never), start() can throw, and continuous sessions on
 * Safari/Chrome may ignore a polite stop(). The previous inline code keyed
 * the toggle off React state alone, so a desynced state could leave the mic
 * stuck "listening" with taps doing nothing.
 *
 * This controller keys off the recognition object itself:
 * - tap while a session exists (whatever the UI state says) ALWAYS stops:
 *   handlers are detached, abort() is tried before stop(), and state resets
 *   synchronously in a finally-style path — never waiting for onend.
 * - every session gets a generation number; late onresult/onerror/onend
 *   from a stopped session are ignored and cannot resurrect listening state
 *   or overwrite text.
 * - a hard timeout auto-stops a forgotten session.
 * Recognition, timers, and callbacks are injected so the logic is testable
 * with a fake recognition object. */

export interface RecognitionLike {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  onstart?: (() => void) | null;
  start: () => void; stop: () => void; abort?: () => void;
}

export interface MicToggleOptions {
  createRecognition: () => RecognitionLike;
  onState: (listening: boolean, target: string) => void;
  onResult: (target: string, transcript: string) => void;
  onError: (errorCode: string) => void;
  timeoutMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => any;
  clearTimeoutFn?: (id: any) => void;
}

export class MicToggle {
  private rec: RecognitionLike | null = null;
  private generation = 0;
  private timer: any = null;
  private target = "note";

  constructor(private opts: MicToggleOptions) {}

  get listening() { return this.rec !== null; }
  get listeningFor() { return this.target; }

  /** Returns true when a session was started, false when stopped/failed. */
  toggle(target = "note"): boolean {
    if (this.rec) { this.stop(); return false; }
    return this.start(target);
  }

  start(target = "note"): boolean {
    this.stop(); // never stack sessions, whatever state we were in
    let rec: RecognitionLike;
    try { rec = this.opts.createRecognition(); }
    catch { this.opts.onError("not-supported"); return false; }
    const gen = ++this.generation;
    const isCurrent = () => this.generation === gen && this.rec === rec;
    rec.lang = "es-US"; rec.interimResults = true; rec.continuous = true;
    rec.onresult = (e: any) => {
      if (!isCurrent()) return;
      const said = Array.from(e.results ?? []).map((r: any) => r[0]?.transcript ?? "").join(" ");
      if (said) this.opts.onResult(target, said);
    };
    rec.onerror = (e: any) => {
      if (!isCurrent()) return;
      const code = String(e?.error ?? "unknown");
      this.stop();
      // "aborted" is our own stop landing; "no-speech" is a quiet timeout —
      // neither deserves a scary error banner.
      if (code !== "aborted" && code !== "no-speech") this.opts.onError(code);
    };
    rec.onend = () => { if (isCurrent()) this.stop(); };
    this.rec = rec;
    this.target = target;
    try {
      rec.start();
    } catch {
      // InvalidStateError etc.: reset fully so the next tap starts clean.
      this.rec = null;
      this.opts.onState(false, target);
      this.opts.onError("start-failed");
      return false;
    }
    this.opts.onState(true, target);
    const setT = this.opts.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = setT(() => { if (isCurrent()) this.stop(); },
      this.opts.timeoutMs ?? 60_000);
    return true;
  }

  /** Stop now, synchronously. Safe to call anytime, any number of times. */
  stop() {
    this.generation += 1; // invalidate every pending handler first
    if (this.timer !== null) {
      (this.opts.clearTimeoutFn ?? clearTimeout)(this.timer);
      this.timer = null;
    }
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      rec.onresult = null; rec.onerror = null; rec.onend = null;
      if ("onstart" in rec) rec.onstart = null;
      try { rec.abort?.(); } catch { /* already dead */ }
      try { rec.stop(); } catch { /* already dead */ }
    }
    this.opts.onState(false, this.target);
  }
}
