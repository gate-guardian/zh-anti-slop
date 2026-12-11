import { densityBudgetDetector } from "./density.ts";
import { hardPatternDetector } from "./hard-pattern.ts";
import { longParagraphStreakDetector, endingElevationDetector, hruleStreakDetector, isomorphicTripleDetector, isomorphicPairDetector } from "./rhythm.ts";
import { proximityRepeatDetector } from "./proximity.ts";
import { headingDensityDetector, whHeadingDetector, fragmentRunDetector, duplicateBlockDetector } from "./paragraph.ts";
import type { Detector } from "./types.ts";

export const DETECTORS: readonly Detector[] = [
  hardPatternDetector,
  densityBudgetDetector,
  longParagraphStreakDetector,
  endingElevationDetector,
  hruleStreakDetector,
  proximityRepeatDetector,
  isomorphicTripleDetector,
  isomorphicPairDetector,
  headingDensityDetector,
  whHeadingDetector,
  fragmentRunDetector,
  duplicateBlockDetector,
];

export type { Detector, DetectorContext } from "./types.ts";
