#!/usr/bin/env node
// ABOUTME: Main CLI entry point for memory extraction and management
// ABOUTME: Provides commands for extracting, searching, and managing memories

import { Command } from 'commander';
import * as dotenv from 'dotenv';
import * as os from 'os';
import * as path from 'path';
import { ExtractCommand } from './commands/extract';
import { SyncCommand } from './commands/sync';

// Load environment variables
dotenv.config();

// Helper to expand tilde in paths
function expandPath(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  if (filePath.startsWith('~')) {
    return path.join(os.homedir(), filePath.slice(1));
  }
  return filePath;
}

const program = new Command();

program
  .name('claude-memory')
  .description('🧠 Multi-dimensional memory extraction for Claude Code conversations')
  .version('1.0.0')
  .configureHelp({
    sortSubcommands: true,
  });

// Extract command
program
  .command('extract')
  .description('🔍 Extract memories from Claude Code conversation logs')
  .option('-s, --since <date>', 'Only process sessions after this date (e.g., "2025-09-01T00:00:00")')
  .option('-p, --projects-dir <dir>', 'Claude projects directory', expandPath(process.env.CLAUDE_PROJECTS_DIR) || path.join(os.homedir(), '.claude/projects'))
  .option('-m, --memories-dir <dir>', 'Memories output directory', expandPath(process.env.MEMORIES_DIR) || path.join(os.homedir(), '.claude/memories'))
  .option('-i, --index-dir <dir>', 'Vector index directory', process.env.INDEX_DIR || './index')
  .option('--dry-run', 'Preview what would be extracted without writing')
  .addHelpText('after', `
Examples:
  $ claude-memory extract --since="2025-09-01T00:00:00"
  $ claude-memory extract --projects-dir=/custom/path

Note: Requires authenticated Claude CLI installation`)
  .action(async (options) => {
    // Expand paths in options
    options.projectsDir = expandPath(options.projectsDir) || options.projectsDir;
    options.memoriesDir = expandPath(options.memoriesDir) || options.memoriesDir;
    options.indexDir = expandPath(options.indexDir) || options.indexDir;

    const command = new ExtractCommand(options);
    await command.execute();
  });

// Info command
program
  .command('info')
  .description('📊 Show system information and status')
  .action(() => {
    console.log('🧠 Claude Memory v1.0.0');
    console.log('Multi-dimensional memory extraction for Claude Code');
    console.log('');
    console.log('📍 Default paths:');
    console.log(`  Projects: ${path.join(os.homedir(), '.claude/projects')}`);
    console.log(`  Memories: ${path.join(os.homedir(), '.claude/memories/extracted')}`);
    console.log('');
    console.log('🔧 Requirements:');
    console.log('  - Claude CLI installed and authenticated');
    console.log('  - Node.js 18+');
    console.log('');
    console.log('📚 Learn more: https://github.com/obra/claude-memory');
  });

// Sync command - bridge extracted memories into MEMORY.md
program
  .command('sync')
  .description('🔄 Sync extracted memories into Claude Code MEMORY.md files')
  .option('-e, --extracted-dir <dir>', 'Directory with extracted memory files', path.join(os.homedir(), '.claude/memories/extracted'))
  .option('-m, --memory-md <path>', 'Target MEMORY.md path (syncs to all projects if not specified)')
  .option('-c, --min-confidence <n>', 'Minimum confidence score to sync (0-5)', '3.5')
  .option('--max-lines <n>', 'Max lines in MEMORY.md (default: 190, leaves buffer under 200 limit)', '190')
  .option('-s, --since <date>', 'Only sync memories created after this ISO date (e.g., "2026-02-01")')
  .option('--dry-run', 'Show what would be synced without writing')
  .option('--list-projects', 'List all project MEMORY.md locations')
  .option('--stats', 'Show extracted memory statistics')
  .addHelpText('after', `
Examples:
  $ claude-memory sync                          # Sync to all project MEMORY.md files
  $ claude-memory sync --dry-run                # Preview what would sync
  $ claude-memory sync --stats                  # Show memory statistics
  $ claude-memory sync --min-confidence 4.0     # Only high-confidence memories
  $ claude-memory sync --since 2026-02-01       # Only recent memories
  $ claude-memory sync --list-projects          # List all MEMORY.md locations
  $ claude-memory sync --memory-md ~/.claude/projects/-Users-me-myproject/memory/MEMORY.md`)
  .action(async (options) => {
    options.extractedDir = expandPath(options.extractedDir) || options.extractedDir;
    options.memoryMd = expandPath(options.memoryMd);

    const command = new SyncCommand({
      extractedDir: options.extractedDir,
      memoryMd: options.memoryMd,
      minConfidence: parseFloat(options.minConfidence),
      maxLines: parseInt(options.maxLines, 10),
      since: options.since,
      dryRun: !!options.dryRun,
      listProjects: !!options.listProjects,
      stats: !!options.stats,
    });
    await command.execute();
  });

// Parse arguments
program.parse(process.argv);

// Show help if no command provided
if (!process.argv.slice(2).length) {
  program.outputHelp();
}