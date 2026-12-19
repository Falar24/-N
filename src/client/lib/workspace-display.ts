export type WorkspaceDisplay = 'full' | 'quick';

export function readWorkspaceDisplay(userId: string): WorkspaceDisplay {
  try {
    return localStorage.getItem('academy-display:' + userId) === 'quick' ? 'quick' : 'full';
  } catch {
    return 'full';
  }
}

export function saveWorkspaceDisplay(userId: string, value: WorkspaceDisplay) {
  try {
    localStorage.setItem('academy-display:' + userId, value);
  } catch {
    // The chosen mode still works for the current page.
  }
}
