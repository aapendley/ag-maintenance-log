export type Urgency = "low" | "normal" | "high" | "unsafe";
export type LogStatus = "open" | "needs_parts" | "done";
export interface ClarifyingChoice { value: string; es: string; en: string; }
export interface ClarifyingQuestion {
  es: string; en: string; field: string;
  /** Tap choices for closed questions; empty for open voice/type questions. */
  choices: ClarifyingChoice[];
}
export interface Analysis {
  equipment: string; equipmentType: string; ranch: string; problemEs: string; problemEn: string;
  location: string; urgency: Urgency; actionEs: string; actionEn: string; parts: string;
  canRun: boolean | null; followUpRequired: boolean; followUpDate: string; followUpNote: string;
  isStandardMaintenance: boolean; nextMaintenanceDate: string; nextMaintenanceEngineHours: number | null;
  engineHours: number | null; laborHours: number | null;
  summaryEs: string; summaryEn: string; clarifyingQuestions: ClarifyingQuestion[];
}
export interface LogEntry extends Analysis {
  id: string; equipmentId?: string | null; loggedBy: string; createdAt: string; status: LogStatus; originalText: string;
}
export interface Worker { id: string; name: string; pin: string; }
export interface WorkerPublic { id: string; name: string; active: boolean; createdAt: string; }
export interface Equipment { id: string; name: string; type: string; ranch: string;
  currentEngineHours: number | null; nextMaintenanceDate: string;
  nextMaintenanceEngineHours: number | null; createdAt: string; }
