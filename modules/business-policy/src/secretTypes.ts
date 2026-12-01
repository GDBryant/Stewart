import type { TextFormat } from "./types.js";

export interface Span {
  start: number;
  end: number;
  kind: string;
}

export type Detection = { spans: Span[] } | { uninspectable: string };

export interface ParsedValue {
  raw: string;
  end: number;
  quoted: boolean;
}

export interface AssignmentContext {
  line: string;
  sep: string;
  format: TextFormat;
  keyIndent: number;
}

export const SECRET_ASSIGNMENT = "secret assignment";
export const UNINSPECTABLE_INPUT = "input exceeds the inspection budget";
