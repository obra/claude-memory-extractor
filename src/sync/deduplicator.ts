// ABOUTME: Deduplication logic for memory sync using ID tracking + fuzzy title matching
// ABOUTME: Prevents the same insight from being synced to MEMORY.md multiple times

import * as fs from 'fs';
import { ExtractedMemoryFile } from './memory-parser';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'in', 'on', 'is', 'and', 'or', 'to', 'of', 'for',
  'with', 'by', 'at', 'from', 'as', 'be', 'was', 'were', 'are', 'been',
  'this', 'that', 'it', 'not', 'but', 'if', 'do', 'does', 'did',
]);

/**
 * Tracks which memory IDs have already been synced.
 * Stored as a JSON file alongside MEMORY.md to survive edits.
 */
export interface SyncState {
  syncedIds: string[];
  lastSync: string;
}

export function loadSyncState(statePath: string): SyncState {
  if (!fs.existsSync(statePath)) {
    return { syncedIds: [], lastSync: '' };
  }
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf-8'));
  } catch {
    return { syncedIds: [], lastSync: '' };
  }
}

export function saveSyncState(statePath: string, state: SyncState): void {
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

/**
 * Check if a memory is a duplicate using two strategies:
 * 1. ID-based: Has this exact memory ID been synced before?
 * 2. Fuzzy title: Do 70%+ of significant title words appear in existing text?
 */
export function isDuplicate(
  memory: ExtractedMemoryFile,
  existingText: string,
  syncedIds: Set<string>,
): boolean {
  // Strategy 1: Exact ID match
  if (syncedIds.has(memory.id)) return true;

  // Strategy 2: Fuzzy title overlap
  const titleWords = memory.title
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w));

  if (titleWords.length < 3) {
    return existingText.toLowerCase().includes(memory.title.toLowerCase());
  }

  const existingLower = existingText.toLowerCase();
  const matches = titleWords.filter(w => existingLower.includes(w)).length;
  return matches / titleWords.length >= 0.7;
}
