/** MediaRecorder capture controller — the reliable voice path on iOS Safari
 *  and installed PWAs, where Web Speech recognition is unavailable or
 *  flaky. Records audio, then hands a Blob to the caller for Whisper
 *  transcription (/api/transcribe).
 *
 * Same race-proofing as MicToggle: tap-while-recording always stops,
 * generation guard ignores late events, tracks are always released,
 * hard timeout auto-stops, cancel() discards without transcribing.
 * getUserMedia / MediaRecorder / timers are injected for testability. */

export interface RecorderLike {
  mimeType: string; state: string;
  ondataavailable: ((e: any) => void) | null;
  onstop: (() => void) | null;
  onerror: ((e: any) => void) | null;
  start: (timeslice?: number) => void; stop: () => void;
}
export interface StreamLike { getTracks: () => { stop: () => void }[] }

export interface AudioRecorderOptions {
  getUserMedia: () => Promise<StreamLike>;
  createRecorder: (stream: StreamLike) => RecorderLike;
  onState: (recording: boolean, target: string) => void;
  onBlob: (target: string, blob: Blob) => void;
  onError: (errorCode: string) => void;
  timeoutMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => any;
  clearTimeoutFn?: (id: any) => void;
}

/** Preferred recording formats: iOS Safari records audio/mp4; Chrome webm/opus. */
export const RECORDER_MIME_CANDIDATES = [
  "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "",
];
export function pickRecorderMime(isTypeSupported: (t: string) => boolean): string {
  return RECORDER_MIME_CANDIDATES.find(t => t === "" || isTypeSupported(t)) ?? "";
}
export function audioExtension(mimeType: string): string {
  if (/mp4|m4a|aac/i.test(mimeType)) return "m4a";
  if (/ogg/i.test(mimeType)) return "ogg";
  if (/wav/i.test(mimeType)) return "wav";
  if (/mpeg|mp3/i.test(mimeType)) return "mp3";
  return "webm";
}
/** iOS (incl. iPadOS desktop-UA) or installed-PWA standalone display. */
export function prefersRecorderPath(env: {
  userAgent: string; platform?: string; maxTouchPoints?: number; standalone?: boolean;
}): boolean {
  const ua = env.userAgent || "";
  const iOS = /iPhone|iPad|iPod/i.test(ua) ||
    (env.platform === "MacIntel" && (env.maxTouchPoints ?? 0) > 1);
  return iOS || Boolean(env.standalone);
}

export class AudioRecorder {
  private rec: RecorderLike | null = null;
  private stream: StreamLike | null = null;
  private chunks: Blob[] = [];
  private generation = 0;
  private timer: any = null;
  private target = "note";
  private starting = false;

  constructor(private opts: AudioRecorderOptions) {}

  get recording() { return this.rec !== null || this.starting; }
  get isStarting() { return this.starting; }
  get recordingFor() { return this.target; }

  /** Tap toggles: recording -> stop + deliver blob; idle -> start. */
  async toggle(target = "note"): Promise<boolean> {
    if (this.rec || this.starting) { this.finish(); return false; }
    return this.start(target);
  }

  async start(target = "note"): Promise<boolean> {
    this.cancel();
    const gen = ++this.generation;
    this.starting = true;
    this.target = target;
    // Show the listening panel immediately, including while the iOS
    // permission prompt is up — previously state only flipped after
    // getUserMedia resolved, so the mic looked dead on first tap.
    this.opts.onState(true, target);
    let stream: StreamLike;
    try {
      stream = await this.opts.getUserMedia();
    } catch (e: any) {
      this.starting = false;
      if (this.generation === gen) {
        this.opts.onState(false, target);
        this.opts.onError(String(e?.name ?? e?.message ?? "mic-denied"));
      }
      return false;
    }
    if (this.generation !== gen) { // cancelled while permission prompt was up
      stream.getTracks().forEach(t => { try { t.stop(); } catch { /* dead */ } });
      this.starting = false;
      return false;
    }
    let rec: RecorderLike;
    try { rec = this.opts.createRecorder(stream); }
    catch {
      this.starting = false;
      this.opts.onState(false, target);
      stream.getTracks().forEach(t => { try { t.stop(); } catch { /* dead */ } });
      this.opts.onError("recorder-not-supported");
      return false;
    }
    this.stream = stream;
    this.rec = rec;
    this.chunks = [];
    this.starting = false;
    const isCurrent = () => this.generation === gen && this.rec === rec;
    rec.ondataavailable = (e: any) => {
      if (isCurrent() && e?.data?.size) this.chunks.push(e.data);
    };
    rec.onerror = (e: any) => {
      if (!isCurrent()) return;
      this.teardown();
      this.opts.onError(String(e?.error?.name ?? e?.name ?? "recorder-error"));
    };
    rec.onstop = () => {
      if (!isCurrent()) return;
      const blob = new Blob(this.chunks, { type: rec.mimeType || "audio/webm" });
      const doneTarget = this.target;
      this.teardown();
      if (blob.size > 0) this.opts.onBlob(doneTarget, blob);
      else this.opts.onError("empty-recording");
    };
    try { rec.start(250); }
    catch {
      this.teardown();
      this.opts.onError("recorder-start-failed");
      return false;
    }
    this.opts.onState(true, target);
    const setT = this.opts.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = setT(() => { if (isCurrent()) this.finish(); },
      this.opts.timeoutMs ?? 60_000);
    return true;
  }

  /** Stop and deliver the audio for transcription. Safe anytime. */
  finish() {
    const rec = this.rec;
    if (!rec) { this.cancel(); return; }
    // Keep generation/handlers: onstop delivers the blob. Just stop tracks
    // after recorder stops; teardown in onstop releases everything.
    try { rec.stop(); }
    catch { this.teardown(); this.opts.onError("recorder-stop-failed"); }
  }

  /** Stop and discard (navigation, logout, analyze). Safe anytime. */
  cancel() {
    this.generation += 1;
    this.starting = false;
    const rec = this.rec;
    this.teardown();
    if (rec) {
      rec.ondataavailable = null; rec.onstop = null; rec.onerror = null;
      try { if (rec.state !== "inactive") rec.stop(); } catch { /* dead */ }
    }
  }

  private teardown() {
    if (this.timer !== null) {
      (this.opts.clearTimeoutFn ?? clearTimeout)(this.timer);
      this.timer = null;
    }
    this.rec = null;
    this.chunks = [];
    const stream = this.stream;
    this.stream = null;
    stream?.getTracks().forEach(t => { try { t.stop(); } catch { /* dead */ } });
    this.opts.onState(false, this.target);
  }
}
