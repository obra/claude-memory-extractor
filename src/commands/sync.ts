// ABOUTME: Sync command implementation for the CLI
// ABOUTME: Bridges extracted memories into Claude Code's MEMORY.md files

import * as fs from 'fs';
import * as path from 'path';
import { loadExtractedMemories } from '../sync/memory-parser';
import { syncMemories, findProjectMemoryPaths, SyncOptions } from '../sync/sync-engine';

export interface SyncCommandOptions {
  extractedDir: string;
  memoryMd?: string;
  minConfidence: number;
  maxLines: number;
  since?: string;
  dryRun: boolean;
  listProjects: boolean;
  stats: boolean;
}

export class SyncCommand {
  constructor(private options: SyncCommandOptions) {}

  async execute(): Promise<void> {
    if (this.options.listProjects) {
      this.listProjects();
      return;
    }

    if (this.options.stats) {
      this.showStats();
      return;
    }

    this.runSync();
  }

  private listProjects(): void {
    const paths = findProjectMemoryPaths();
    if (paths.length === 0) {
      console.log('No project memory directories found.');
      return;
    }

    console.log(`Found ${paths.length} project memory locations:\n`);
    for (const p of paths) {
      const exists = fs.existsSync(p);
      let lines = 0;
      if (exists) {
        const content = fs.readFileSync(p, 'utf-8');
        lines = content.trim() ? content.trim().split('\n').length : 0;
      }
      const status = exists ? `${lines} lines` : 'not created';
      // Show just the project slug from the path
      const projectSlug = path.basename(path.dirname(path.dirname(p)));
      console.log(`  ${projectSlug}`);
      console.log(`    ${p} [${status}]`);
    }
  }

  private showStats(): void {
    if (!fs.existsSync(this.options.extractedDir)) {
      console.log(`No extracted memories found at: ${this.options.extractedDir}`);
      return;
    }

    const allMemories = loadExtractedMemories(this.options.extractedDir, 0);
    console.log(`Total extracted memories: ${allMemories.length}\n`);

    if (allMemories.length === 0) return;

    // By confidence
    const byConf: Record<string, number> = {};
    for (const m of allMemories) {
      const bucket = `${Math.round(m.confidence)}`;
      byConf[bucket] = (byConf[bucket] || 0) + 1;
    }

    console.log('By confidence:');
    for (const k of Object.keys(byConf).sort().reverse()) {
      const bar = '#'.repeat(byConf[k]);
      console.log(`  ${k}/5: ${String(byConf[k]).padStart(3)} ${bar}`);
    }

    // By type
    const byType: Record<string, number> = {};
    for (const m of allMemories) {
      byType[m.memoryType] = (byType[m.memoryType] || 0) + 1;
    }

    console.log('\nBy type:');
    const sortedTypes = Object.entries(byType).sort((a, b) => b[1] - a[1]);
    for (const [type, count] of sortedTypes) {
      console.log(`  ${type}: ${count}`);
    }

    // Summary
    const highConf = allMemories.filter(m => m.confidence >= 3.5);
    console.log(`\nHigh confidence (>= 3.5): ${highConf.length}/${allMemories.length}`);
  }

  private runSync(): void {
    if (!fs.existsSync(this.options.extractedDir)) {
      console.error(`Error: Extracted memories directory not found: ${this.options.extractedDir}`);
      process.exit(1);
    }

    const syncOptions: SyncOptions = {
      extractedDir: this.options.extractedDir,
      memoryMdPath: this.options.memoryMd,
      minConfidence: this.options.minConfidence,
      maxLines: this.options.maxLines,
      since: this.options.since,
      dryRun: this.options.dryRun,
    };

    const results = syncMemories(syncOptions);

    if (results.length === 0) return;

    const prefix = this.options.dryRun ? '[DRY RUN] ' : '';

    console.log(`\n${prefix}Sync results:\n`);

    for (const result of results) {
      const projectSlug = path.basename(path.dirname(path.dirname(result.target)));
      console.log(`  ${projectSlug}:`);
      console.log(`    Scanned: ${result.totalScanned}, Synced: ${result.synced}, Duplicates: ${result.skippedDup}`);

      if (result.reason) {
        console.log(`    Note: ${result.reason}`);
      }

      if (this.options.dryRun && result.entries && result.entries.length > 0) {
        console.log('\n    Would append:');
        console.log('    ---');
        for (const entry of result.entries) {
          for (const line of entry.split('\n')) {
            console.log(`    ${line}`);
          }
        }
        console.log('    ---');
      }
    }

    const totalSynced = results.reduce((sum, r) => sum + r.synced, 0);
    const totalTargets = results.length;
    console.log(`\n${prefix}Total: ${totalSynced} memories synced across ${totalTargets} project(s)`);
  }
}
