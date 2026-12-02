// The types of src/ortho.ts, by hand and only as wide as the clinic uses them: the copied source is
// written for `strict: false`, so the clinic's strict typecheck reads this file instead of the source.
// When the clinic starts using another prop or function, add it here from the source's own signature.
import type { ReactNode } from "react";

/** A chart as the engine serialises it (`{version, globals, teeth, case?, plan?}`), stored as JSON. */
export type OdontogramPayload = Record<string, unknown>;

/** A standalone SVG with its size in CSS pixels. */
export interface BuiltSvg { xml: string; width: number; height: number }

export interface OdontogramProviderProps {
  language?: "fa" | "en";
  numberingSystem?: "FDI" | "UNIVERSAL" | "PALMER";
  darkMode?: boolean;
  readOnly?: boolean;
  enableNotes?: boolean;
  enableIcdas?: boolean;
  pulpDetailLevel?: "simple" | "aae";
  wearDetailLevel?: "simple" | "complex";
  discolorationDetailLevel?: "simple" | "complex";
  surfaceNotation?: "simple" | "full";
  showStatusCard?: boolean;
  showOrthoCard?: boolean;
  toothInfo?: boolean;
  children?: ReactNode;
}

export function OdontogramProvider(props: OdontogramProviderProps): ReactNode;

/** The part of the provider's context the clinic reads. */
export interface OdontogramUi {
  activeView: "odontogram" | "dentalChart";
  setActiveView: (view: "odontogram" | "dentalChart") => void;
  isPerioView: boolean;
  confirmOpen: boolean;
  t: (key: string) => string;
}
export function useOdontogramUi(): OdontogramUi;

export function OdontogramChartSurface(): ReactNode;
export function ToothControlsSurface(): ReactNode;
export function ToothInfoSurface(): ReactNode;
export function PerioChart(props: { inline?: boolean; open?: boolean; onClose?: () => void }): ReactNode;
export function PerioSidebar(): ReactNode;
export function DualStateConfirm(props: { open: boolean; t: (key: string) => string; onAccept: () => void; onCancel: () => void }): ReactNode;

/** The mounted chart as one SVG, each tooth a nested <svg data-tooth data-view> (Ortho patch 4); null before the grid exists. */
export function buildOdontogramSvg(opts?: { labelFontScale?: number; packFactor?: number }): BuiltSvg | null;
/** The full-mouth perio chart as one SVG, from the engine's state (no grid needed). */
export function buildPerioSvg(opts?: { fontSize?: number; rowHeight?: number; toothGap?: number; showEmptyRows?: boolean; labelPlacement?: "center" | "edge" }): Promise<BuiltSvg | null>;
/** The status chart's payload, as exportStatus would write it. */
export function getStatusChart(): OdontogramPayload;
/** Replaces the whole chart with a payload and repaints; needs the grid (see whenOdontogramReady). */
export function importStatus(data: OdontogramPayload): void;
/** Calls back after every change of the engine's state; returns the unsubscribe. */
export function onStateChange(cb: () => void): () => void;
/** Resolves once the mounted engine has drawn its grid (Ortho patch 7). */
export function whenOdontogramReady(): Promise<void>;
export function clearSelection(): void;
export function getSelectedTeeth(): number[];
export function isDualStateConfirmPending(): boolean;
export function acceptDualStateConfirm(): void;
export function cancelDualStateConfirm(): void;
