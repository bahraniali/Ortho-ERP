// Ortho Clinic's entry into its copy of React Advanced Odontogram (MIT, Zoltán Dul; see ../LICENSE and
// ../ORTHO-PATCHES.md). Only what the clinic uses is exported here; its types are in ../ortho.d.ts.
// The scoped stylesheet comes with it: every rule lives under `.odon-scope` (tools/scope-css.mjs).
import "./index.scoped.css";

export { OdontogramProvider, useOdontogramUi } from "./OdontogramContext";
export { default as OdontogramChartSurface } from "./surfaces/OdontogramChartSurface";
export { default as ToothControlsSurface } from "./surfaces/ToothControlsSurface";
export { default as ToothInfoSurface } from "./surfaces/ToothInfoSurface";
export { default as PerioChart } from "./PerioChart";
export { default as PerioSidebar } from "./PerioSidebar";
export { default as DualStateConfirm } from "./DualStateConfirm";
export {
  buildOdontogramSvg,
  getStatusChart,
  importStatus,
  onStateChange,
  whenOdontogramReady,
  clearSelection,
  getSelectedTeeth,
  isDualStateConfirmPending,
  acceptDualStateConfirm,
  cancelDualStateConfirm,
} from "./odontogram";
export { buildPerioSvg } from "./perioExport";
