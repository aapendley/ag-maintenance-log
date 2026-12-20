export type Urgency = "low" | "normal" | "high" | "unsafe";
export type LogStatus = "open" | "needs_parts" | "done";
export interface ClarifyingChoice { value: string; es: string; en: string; }
export interface ClarifyingQuestion {
  es: string; en: string; field: string;
  /** Tap choices for closed questions; empty for open voice/type questions.
      Equipment/ranch identity questions carry known-record / known-ranch
      chips plus the same free voice/type answer path. */
  choices: ClarifyingChoice[];
}
export interface Analysis {
  equipment: string; equipmentType: string; ranch: string; problemEs: string; problemEn: string;
  /** Serial / unit ID when stated or on the matched equipment record. */
  serialNumber: string;
  /** Matched existing equipment record id, when identity resolved to one. */
  equipmentId: string | null;
  /** Ranch is settled: a ranch name, or the worker explicitly said none.
      A log must not save until this and specific equipment both hold. */
  ranchConfirmed: boolean;
  location: string; urgency: Urgency; actionEs: string; actionEn: string; parts: string;
  canRun: boolean | null; followUpRequired: boolean; followUpDate: string; followUpNote: string;
  isStandardMaintenance: boolean; nextMaintenanceDate: string; nextMaintenanceEngineHours: number | null;
  engineHours: number | null; laborHours: number | null;
  summaryEs: string; summaryEn: string; clarifyingQuestions: ClarifyingQuestion[];
}
export interface LogEntry extends Analysis {
  id: string; loggedBy: string; createdAt: string; status: LogStatus; originalText: string;
}
export interface Worker { id: string; name: string; pin: string; }
export interface WorkerPublic { id: string; name: string; active: boolean; createdAt: string; }
export interface Equipment { id: string; name: string; type: string; ranch: string;
  /** Serial / unit ID (optional; blank until a manager or log supplies it). */
  serialNumber: string;
  currentEngineHours: number | null; nextMaintenanceDate: string;
  nextMaintenanceEngineHours: number | null; createdAt: string; }
