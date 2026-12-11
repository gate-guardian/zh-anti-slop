import type { DiagnosticSeverity } from "./analyzer.ts";

export function severityFor(
  value: number,
  threshold: number,
  warningRatio: number,
): DiagnosticSeverity {
  return value >= threshold * warningRatio ? "warning" : "suggestion";
}
