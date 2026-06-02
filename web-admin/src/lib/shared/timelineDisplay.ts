/** Queue / handoff stages should not show a worker name in status history. */
export const shouldShowTimelineWorker = (stage: unknown) => {
  const value = String(stage || '').trim();
  if (!value) return false;
  if (value.startsWith('in')) return true;
  if (value === 'readyForRework' || value === 'rework') return true;
  return false;
};

export const formatTimelineActorLabel = (
  entry: { stage?: string; workerId?: number; workerName?: string },
  options?: {
    workerNames?: Map<number, string>;
    assignedWorkerId?: number;
    assignedWorkerName?: string;
  },
) => {
  if (!shouldShowTimelineWorker(entry.stage)) {
    return '—';
  }
  const workerId = Number(entry.workerId || 0);
  return String(entry.workerName || '').trim()
    || (workerId && options?.workerNames?.get(workerId))
    || (workerId && workerId === Number(options?.assignedWorkerId || 0) ? String(options?.assignedWorkerName || '').trim() : '')
    || (workerId ? `Worker #${workerId}` : 'System');
};