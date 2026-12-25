export interface TrainingDeletionPreview {
  title: string;
  date: string;
  category: string;
  revision: string;
  protected: boolean;
  counts: Record<'attendance' | 'ratings' | 'evaluations' | 'discipline' | 'revisions' | 'members' | 'baselines', number>;
}

export type DeletionResult = TrainingDeletionPreview | { conflict: true } | { success: true; id: string } | null;

export function deletionRequest(preview: boolean, body?: { revision?: unknown; reason?: unknown }) {
  return {
    preview,
    revision: typeof body?.revision === 'string' ? body.revision : null,
    reason: typeof body?.reason === 'string' ? body.reason.trim() : '',
  };
}
export type DeletionRequest = ReturnType<typeof deletionRequest>;
