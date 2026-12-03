import type { ProgressStage } from "../converter/protocol";
import {
  DEFAULT_SETTINGS,
  type ConvertSettings,
  type GifAnalysis,
  type PifError,
  type PifSummary,
} from "../converter/types";

export type Phase = "empty" | "analyzing" | "ready" | "converting" | "done" | "error";

export interface Source {
  name: string;
  size: number;
  blob: Blob;
}

export interface AppState {
  phase: Phase;
  source: Source | null;
  analysis: GifAnalysis | null;
  settings: ConvertSettings;
  customColor: string;
  progress: { stage: ProgressStage; completed: number; total: number } | null;
  summary: PifSummary | null;
  error: PifError | null;
  info: string | null;
}

export const initialState: AppState = {
  phase: "empty",
  source: null,
  analysis: null,
  settings: DEFAULT_SETTINGS,
  customColor: "#ffffff",
  progress: null,
  summary: null,
  error: null,
  info: null,
};

export type Action =
  | { type: "file-selected"; source: Source }
  | { type: "analysis-ok"; analysis: GifAnalysis }
  | { type: "analysis-failed"; error: PifError }
  | { type: "settings"; settings: ConvertSettings; customColor?: string }
  | { type: "convert-started" }
  | { type: "progress"; stage: ProgressStage; completed: number; total: number }
  | { type: "convert-done"; summary: PifSummary | null }
  | { type: "convert-failed"; error: PifError }
  | { type: "convert-cancelled" }
  | { type: "reopen-settings" }
  | { type: "reset" };

export function reducer(state: AppState, a: Action): AppState {
  switch (a.type) {
    case "file-selected":
      return { ...initialState, settings: state.settings, customColor: state.customColor, phase: "analyzing", source: a.source };
    case "analysis-ok":
      return { ...state, phase: "ready", analysis: a.analysis, error: null, info: null };
    case "analysis-failed":
      return { ...state, phase: "error", analysis: null, error: a.error };
    case "settings":
      return {
        ...state,
        settings: a.settings,
        customColor: a.customColor ?? state.customColor,
        phase: state.source && (state.phase === "ready" || state.phase === "error") ? "analyzing" : state.phase,
        error: state.phase === "error" && state.source ? null : state.error,
      };
    case "convert-started":
      return { ...state, phase: "converting", progress: { stage: "validating", completed: 0, total: 1 }, error: null, info: null, summary: null };
    case "progress":
      return state.phase === "converting"
        ? { ...state, progress: { stage: a.stage, completed: a.completed, total: a.total } }
        : state;
    case "convert-done":
      return { ...state, phase: "done", summary: a.summary, progress: null };
    case "convert-failed":
      return { ...state, phase: "error", error: a.error, progress: null };
    case "convert-cancelled":
      return { ...state, phase: state.analysis ? "ready" : "empty", progress: null, info: "The conversion was cancelled. Nothing was kept." };
    case "reopen-settings":
      return { ...state, phase: state.analysis ? "ready" : "empty", summary: null, info: null };
    case "reset":
      return { ...initialState, settings: state.settings, customColor: state.customColor };
  }
}

export function canConvert(s: AppState): boolean {
  return s.phase === "ready" && s.analysis !== null && !s.analysis.memory.exceedsLimit;
}
