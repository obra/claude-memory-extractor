// ABOUTME: Tests for the memory sync pipeline
// ABOUTME: Covers parsing, deduplication, and sync engine

import * as fs from 'fs';
import * as path from 'path';
import { parseFrontmatter, parseMemoryFile, loadExtractedMemories } from '../../src/sync/memory-parser';
import { isDuplicate, loadSyncState, saveSyncState } from '../../src/sync/deduplicator';
import { syncToTarget } from '../../src/sync/sync-engine';

const fixturesDir = path.join(__dirname, '../fixtures/sync');

const SAMPLE_MEMORY = `---
id: "mem-2026-01-15T10-00-00-session-abc123-000"
created: "2026-01-15T10:00:00Z"
confidence: 4.2
trigger: "when debugging MCP tools"
tags: ["project:kite", "type:pattern", "domain:technical"]
source:
  session: "abc123"
---

# Always Restart Claude Code After MCP Changes

FastMCP caches modules at startup. Editing tool code does not reload it.
The fix won't take effect until Claude Code is restarted.

## Root Cause Analysis

Surface: MCP tool still fails after code fix
`;

const LOW_CONFIDENCE_MEMORY = `---
id: "mem-2026-01-16T10-00-00-session-def456-000"
created: "2026-01-16T10:00:00Z"
confidence: 2.0
trigger: "uncertain scenario"
tags: ["type:discovery"]
source:
  session: "def456"
---

# Uncertain Insight About Auth Patterns

This might be useful but confidence is low.
`;

const SECOND_MEMORY = `---
id: "mem-2026-01-17T10-00-00-session-ghi789-000"
created: "2026-01-17T10:00:00Z"
confidence: 4.8
trigger: "when placing orders"
tags: ["project:kite", "type:rule", "domain:technical"]
source:
  session: "ghi789"
---

# Validate Position Quantity Before Booking Profit

Per-order profit booking requires matching order quantities, not position averages.
`;

beforeAll(() => {
  fs.mkdirSync(fixturesDir, { recursive: true });
  fs.writeFileSync(path.join(fixturesDir, 'pattern-abc123-000.md'), SAMPLE_MEMORY);
  fs.writeFileSync(path.join(fixturesDir, 'discovery-def456-000.md'), LOW_CONFIDENCE_MEMORY);
  fs.writeFileSync(path.join(fixturesDir, 'rule-ghi789-000.md'), SECOND_MEMORY);
});

afterAll(() => {
  fs.rmSync(fixturesDir, { recursive: true, force: true });
});

describe('parseFrontmatter', () => {
  it('should parse standard frontmatter', () => {
    const result = parseFrontmatter(SAMPLE_MEMORY);
    expect(result.id).toBe('mem-2026-01-15T10-00-00-session-abc123-000');
    expect(result.created).toBe('2026-01-15T10:00:00Z');
    expect(result.confidence).toBe(4.2);
    expect(result.trigger).toBe('when debugging MCP tools');
  });

  it('should parse tags as array', () => {
    const result = parseFrontmatter(SAMPLE_MEMORY);
    expect(result.tags).toEqual(['project:kite', 'type:pattern', 'domain:technical']);
  });

  it('should return empty for non-frontmatter text', () => {
    const result = parseFrontmatter('Just regular text');
    expect(result).toEqual({});
  });

  it('should return empty for unclosed frontmatter', () => {
    const result = parseFrontmatter('---\nid: test\nno closing');
    expect(result).toEqual({});
  });

  it('should handle confidence as number', () => {
    const result = parseFrontmatter('---\nid: test\nconfidence: 3.7\n---\n');
    expect(result.confidence).toBe(3.7);
  });

  it('should handle invalid confidence gracefully', () => {
    const result = parseFrontmatter('---\nid: test\nconfidence: not-a-number\n---\n');
    expect(result.confidence).toBe(0);
  });
});

describe('parseMemoryFile', () => {
  it('should parse a valid memory file', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'pattern-abc123-000.md'));
    expect(mem).not.toBeNull();
    expect(mem!.id).toBe('mem-2026-01-15T10-00-00-session-abc123-000');
    expect(mem!.title).toBe('Always Restart Claude Code After MCP Changes');
    expect(mem!.confidence).toBe(4.2);
    expect(mem!.memoryType).toBe('pattern');
  });

  it('should infer type from filename', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'rule-ghi789-000.md'));
    expect(mem!.memoryType).toBe('rule');
  });

  it('should return null for non-existent file', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'nope.md'));
    expect(mem).toBeNull();
  });

  it('should return null for file without id', () => {
    const tmpPath = path.join(fixturesDir, 'no-id.md');
    fs.writeFileSync(tmpPath, '---\nconfidence: 4.0\n---\n# Title\n');
    const mem = parseMemoryFile(tmpPath);
    expect(mem).toBeNull();
    fs.unlinkSync(tmpPath);
  });
});

describe('loadExtractedMemories', () => {
  it('should load all memories above default confidence', () => {
    const mems = loadExtractedMemories(fixturesDir);
    // Default threshold 3.5: should get 2 (4.2 and 4.8), skip 2.0
    expect(mems.length).toBe(2);
    expect(mems.every(m => m.confidence >= 3.5)).toBe(true);
  });

  it('should load all memories with zero threshold', () => {
    const mems = loadExtractedMemories(fixturesDir, 0);
    expect(mems.length).toBe(3);
  });

  it('should filter by since date', () => {
    const mems = loadExtractedMemories(fixturesDir, 0, '2026-01-16');
    // Only memories created on or after Jan 16
    expect(mems.every(m => m.created >= '2026-01-16')).toBe(true);
  });

  it('should return empty for non-existent directory', () => {
    const mems = loadExtractedMemories('/nonexistent/path');
    expect(mems).toEqual([]);
  });
});

describe('isDuplicate', () => {
  it('should detect ID-based duplicates', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'pattern-abc123-000.md'))!;
    const syncedIds = new Set([mem.id]);
    expect(isDuplicate(mem, '', syncedIds)).toBe(true);
  });

  it('should detect fuzzy title duplicates', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'pattern-abc123-000.md'))!;
    const existing = '### Always Restart Claude Code After MCP Changes\nSome existing text.';
    expect(isDuplicate(mem, existing, new Set())).toBe(true);
  });

  it('should not flag unrelated content as duplicate', () => {
    const mem = parseMemoryFile(path.join(fixturesDir, 'pattern-abc123-000.md'))!;
    const existing = '### Unrelated Topic About Database Migrations\nNothing similar here.';
    expect(isDuplicate(mem, existing, new Set())).toBe(false);
  });
});

describe('syncState', () => {
  const statePath = path.join(fixturesDir, 'test-state.json');

  afterEach(() => {
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  });

  it('should return empty state for missing file', () => {
    const state = loadSyncState('/nonexistent/state.json');
    expect(state.syncedIds).toEqual([]);
    expect(state.lastSync).toBe('');
  });

  it('should round-trip save and load', () => {
    const state = { syncedIds: ['id-1', 'id-2'], lastSync: '2026-02-06T00:00:00Z' };
    saveSyncState(statePath, state);
    const loaded = loadSyncState(statePath);
    expect(loaded).toEqual(state);
  });
});

describe('syncToTarget', () => {
  const targetDir = path.join(fixturesDir, 'target');
  const targetPath = path.join(targetDir, 'MEMORY.md');
  const statePath = path.join(targetDir, '.memory-sync-state.json');

  beforeEach(() => {
    fs.mkdirSync(targetDir, { recursive: true });
    // Clean up from previous runs
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    if (fs.existsSync(targetPath + '.bak')) fs.unlinkSync(targetPath + '.bak');
  });

  afterAll(() => {
    fs.rmSync(targetDir, { recursive: true, force: true });
  });

  it('should sync memories to a new MEMORY.md', () => {
    const memories = loadExtractedMemories(fixturesDir);
    const result = syncToTarget(memories, targetPath, 190, false);

    expect(result.synced).toBeGreaterThan(0);
    expect(fs.existsSync(targetPath)).toBe(true);

    const content = fs.readFileSync(targetPath, 'utf-8');
    expect(content).toContain('Extracted Insights');
    expect(content).toContain('Always Restart Claude Code');
  });

  it('should create backup before modifying existing MEMORY.md', () => {
    fs.writeFileSync(targetPath, '# Existing Memory\n\nSome content.\n');

    const memories = loadExtractedMemories(fixturesDir);
    syncToTarget(memories, targetPath, 190, false);

    expect(fs.existsSync(targetPath + '.bak')).toBe(true);
    const backup = fs.readFileSync(targetPath + '.bak', 'utf-8');
    expect(backup).toContain('Existing Memory');
  });

  it('should not write in dry-run mode', () => {
    const memories = loadExtractedMemories(fixturesDir);
    const result = syncToTarget(memories, targetPath, 190, true);

    expect(result.synced).toBeGreaterThan(0);
    expect(result.entries).toBeDefined();
    expect(fs.existsSync(targetPath)).toBe(false);
  });

  it('should skip already-synced memories on second run', () => {
    const memories = loadExtractedMemories(fixturesDir);

    // First sync
    const result1 = syncToTarget(memories, targetPath, 190, false);
    expect(result1.synced).toBeGreaterThan(0);

    // Second sync — should find nothing new
    const result2 = syncToTarget(memories, targetPath, 190, false);
    expect(result2.synced).toBe(0);
    expect(result2.skippedDup).toBe(memories.length);
  });

  it('should respect line limit', () => {
    // Create MEMORY.md with content near the limit
    const existingLines = Array(185).fill('existing line').join('\n');
    fs.writeFileSync(targetPath, existingLines);

    const memories = loadExtractedMemories(fixturesDir);
    syncToTarget(memories, targetPath, 190, false);

    // Should sync very few or none due to line limit
    const finalContent = fs.readFileSync(targetPath, 'utf-8');
    const lineCount = finalContent.trim().split('\n').length;
    expect(lineCount).toBeLessThanOrEqual(190);
  });
});
