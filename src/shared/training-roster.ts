import type { TrainingAttendanceCoverage } from './dashboard.ts';

export interface TrainingRosterRevision {
  version: number;
  playerIds: string[];
  confirmedBy: string;
  confirmedAt: string;
  reason: string | null;
}

export interface TrainingRosterCandidate {
  id: string;
  name: string;
  category: string;
  historical: boolean;
  hasEvidence: boolean;
  recorded: boolean;
  selectable: boolean;
}

export interface TrainingRosterDetails {
  canConfirm: boolean;
  candidates: TrainingRosterCandidate[];
  suggestedIds: string[];
  confirmed: TrainingRosterRevision | null;
  history: TrainingRosterRevision[];
  coverage: TrainingAttendanceCoverage;
}
