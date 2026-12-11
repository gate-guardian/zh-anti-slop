import type {
  DiagnosticPass,
  DensityResult,
  Diagnostic,
} from "../analyzer.ts";
import type { Config } from "../config.ts";
import type { DocumentIR } from "../document.ts";

export interface DetectorContext {
  ir: DocumentIR;
  config: Config;
  densities: DensityResult[];
}

export interface Detector {
  id: string;
  pass: DiagnosticPass;
  run(ctx: DetectorContext): Diagnostic[];
}
