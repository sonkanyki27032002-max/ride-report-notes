import { getAppSetting, setAppSetting } from './repository';
import type { PriorityLevel } from '../types/models';

export interface FindingDraft {
  reportId: string;
  findingId?: string;
  date: string;
  areaName: string;
  equipment: string;
  findingDescription: string;
  priority: PriorityLevel;
  recommendation: string;
  inspectedBy: string;
  photoIds: string[];
  savedAt: number;
}

export type DraftSaveStatus =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved'; savedAt: number }
  | { state: 'error'; message: string };

function buildDraftKey(reportId: string, findingId?: string): string {
  return `draft_finding::${reportId}::${findingId || 'new'}`;
}

/**
 * Persists a Finding form draft cleanly into app_settings (SQLite on Android, IndexedDB on Web).
 * Throws if storage fails so UI NEVER falsely reports "Saved".
 */
export async function saveFindingDraft(draft: FindingDraft): Promise<number> {
  const key = buildDraftKey(draft.reportId, draft.findingId);
  const now = Date.now();
  const payload: FindingDraft = { ...draft, savedAt: now };
  const serialized = JSON.stringify(payload);
  await setAppSetting(key, serialized);

  // Verify round-trip readback to guarantee persistence actually succeeded
  const verify = await getAppSetting(key);
  if (!verify) {
    throw new Error('Không thể xác nhận bản nháp đã được ghi vào bộ nhớ trình duyệt.');
  }
  return now;
}

export async function loadFindingDraft(
  reportId: string,
  findingId?: string
): Promise<FindingDraft | null> {
  const key = buildDraftKey(reportId, findingId);
  const raw = await getAppSetting(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as FindingDraft;
    if (!parsed || typeof parsed !== 'object' || !parsed.savedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function clearFindingDraft(reportId: string, findingId?: string): Promise<void> {
  const key = buildDraftKey(reportId, findingId);
  await setAppSetting(key, '');
}
