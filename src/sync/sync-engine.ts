// ABOUTME: Core sync engine that bridges extracted memories into MEMORY.md
// ABOUTME: Handles filtering, dedup, line-limit enforcement, and backup

import * as fs from 'fs';
import * as path from 'path';
import { ExtractedMemoryFile, loadExtractedMemories } from './memory-parser';
import { isDuplicate, loadSyncState, saveSyncState, SyncState } from './deduplicator';

export interface SyncOptions {
  extractedDir: string;
  memoryMdPath?: string;
  minConfidence: number;
  maxLines: number;
  since?: string;
  dryRun: boolean;
}

export interface SyncResult {
  synced: number;
  skippedDup: number;
  totalScanned: number;
  target: string;
  reason?: string;
  entries?: string[];
}

/**
 * Format a single memory as a compact MEMORY.md entry.
 */
function formatMemoryEntry(memory: ExtractedMemoryFile): string {
  const date = memory.created.slice(0, 10) || 'unknown';
  const tags = memory.tags
    .slice(0, 3)
    .map(t => t.split(':').pop() || t)
    .join(', ');

  const lines = [
    `### ${memory.title}`,
    memory.trigger ? `- **When**: ${memory.trigger}` : '',
    `- **Confidence**: ${memory.confidence}/5 | **Type**: ${memory.memoryType}${tags ? ` | ${tags}` : ''}`,
    `- **Date**: ${date}`,
    '',
  ];

  return lines.filter(l => l !== '' || l === '').join('\n');
}

function countLines(text: string): number {
  if (!text.trim()) return 0;
  return text.trim().split('\n').length;
}

/**
 * Find all MEMORY.md files across Claude Code projects.
 */
export function findProjectMemoryPaths(): string[] {
  const projectsDir = path.join(require('os').homedir(), '.claude', 'projects');
  if (!fs.existsSync(projectsDir)) return [];

  const results: string[] = [];
  findMemoryDirsRecursive(projectsDir, results);
  return results;
}

function findMemoryDirsRecursive(dir: string, results: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'memory') {
        results.push(path.join(fullPath, 'MEMORY.md'));
      } else {
        findMemoryDirsRecursive(fullPath, results);
      }
    }
  }
}

/**
 * Create a backup of MEMORY.md before modification.
 */
function backupMemoryMd(memoryMdPath: string): string | null {
  if (!fs.existsSync(memoryMdPath)) return null;

  const backupPath = memoryMdPath + '.bak';
  fs.copyFileSync(memoryMdPath, backupPath);
  return backupPath;
}

/**
 * Sync extracted memories into a single MEMORY.md file.
 */
export function syncToTarget(
  memories: ExtractedMemoryFile[],
  memoryMdPath: string,
  maxLines: number,
  dryRun: boolean,
): SyncResult {
  const existing = fs.existsSync(memoryMdPath)
    ? fs.readFileSync(memoryMdPath, 'utf-8')
    : '';

  // Load sync state (tracked IDs)
  const statePath = memoryMdPath.replace(/MEMORY\.md$/, '.memory-sync-state.json');
  const syncState = loadSyncState(statePath);
  const syncedIds = new Set(syncState.syncedIds);

  // Filter duplicates
  const newMemories = memories.filter(m => !isDuplicate(m, existing, syncedIds));
  // Sort by confidence descending
  newMemories.sort((a, b) => b.confidence - a.confidence);

  if (newMemories.length === 0) {
    return {
      synced: 0,
      skippedDup: memories.length,
      totalScanned: memories.length,
      target: memoryMdPath,
    };
  }

  // Build entries respecting line limit
  const currentLines = countLines(existing);
  const headerLines = 2; // section header + blank line
  const entries: string[] = [];
  const syncedNewIds: string[] = [];
  let addedLines = 0;

  for (const mem of newMemories) {
    const entry = formatMemoryEntry(mem);
    const entryLines = countLines(entry);

    if (currentLines + headerLines + addedLines + entryLines > maxLines) break;

    entries.push(entry);
    syncedNewIds.push(mem.id);
    addedLines += entryLines;
  }

  if (entries.length === 0) {
    return {
      synced: 0,
      skippedDup: memories.length - newMemories.length,
      totalScanned: memories.length,
      target: memoryMdPath,
      reason: 'MEMORY.md at line limit',
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const newSection = `\n## Extracted Insights (synced ${today})\n\n${entries.join('\n')}\n`;

  if (dryRun) {
    return {
      synced: entries.length,
      skippedDup: memories.length - newMemories.length,
      totalScanned: memories.length,
      target: memoryMdPath,
      entries: entries,
    };
  }

  // Backup before writing
  backupMemoryMd(memoryMdPath);

  // Ensure parent directory exists
  fs.mkdirSync(path.dirname(memoryMdPath), { recursive: true });

  // Append new section
  fs.appendFileSync(memoryMdPath, newSection, 'utf-8');

  // Update sync state
  const updatedState: SyncState = {
    syncedIds: [...syncState.syncedIds, ...syncedNewIds],
    lastSync: new Date().toISOString(),
  };
  saveSyncState(statePath, updatedState);

  return {
    synced: entries.length,
    skippedDup: memories.length - newMemories.length,
    totalScanned: memories.length,
    target: memoryMdPath,
  };
}

/**
 * Main sync orchestrator: extracted memories -> one or more MEMORY.md files.
 */
export function syncMemories(options: SyncOptions): SyncResult[] {
  const memories = loadExtractedMemories(
    options.extractedDir,
    options.minConfidence,
    options.since,
  );

  if (memories.length === 0) {
    console.log('No extracted memories found above confidence threshold.');
    return [];
  }

  const targets = options.memoryMdPath
    ? [options.memoryMdPath]
    : findProjectMemoryPaths();

  if (targets.length === 0) {
    console.log('No project MEMORY.md files found. Use --memory-md to specify one.');
    return [];
  }

  const results: SyncResult[] = [];

  for (const target of targets) {
    const result = syncToTarget(memories, target, options.maxLines, options.dryRun);
    results.push(result);
  }

  return results;
}
