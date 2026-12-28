export type ScenarioStatus = "pass" | "fail";

export type ScenarioRecord = {
  id: string;
  title: string;
  status: ScenarioStatus;
  trigger: string;
  model: "gpt-5.6-luna";
  ids: Record<string, string | null | undefined>;
  evidence: Record<string, unknown>;
  error?: string;
  durationMs: number;
};

export type SuiteReport = {
  suite: "harbor-press";
  startedAt: string;
  finishedAt: string;
  home: string;
  destroyed: boolean;
  passed: number;
  failed: number;
  scenarios: ScenarioRecord[];
};

export class ScenarioFail extends Error {
  readonly evidence: Record<string, unknown>;
  constructor(message: string, evidence: Record<string, unknown> = {}) {
    super(message);
    this.name = "ScenarioFail";
    this.evidence = evidence;
  }
}

export function assert(condition: unknown, message: string, evidence: Record<string, unknown> = {}): asserts condition {
  if (!condition) throw new ScenarioFail(message, evidence);
}
