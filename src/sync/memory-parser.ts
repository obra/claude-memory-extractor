// ABOUTME: Parses extracted memory markdown files with YAML frontmatter
// ABOUTME: Converts raw memory files into typed ExtractedMemoryFile objects

import * as fs from 'fs';
import * as path from 'path';

export interface ExtractedMemoryFile {
  id: string;
  created: string;
  confidence: number;
  trigger: string;
  tags: string[];
  title: string;
  body: string;
  sourceFile: string;
  memoryType: MemoryType;
}

export type MemoryType = 'pattern' | 'failure' | 'discovery' | 'rule' | 'workflow' | 'unknown';

/**
 * Parse YAML-ish frontmatter from markdown.
 * Handles the frontmatter format used by the multi-dimensional extractor agent.
 * No external YAML dependency needed.
 */
export function parseFrontmatter(text: string): Record<string, string | number | string[]> {
  if (!text.startsWith('---')) return {};

  const end = text.indexOf('---', 3);
  if (end === -1) return {};

  const fmText = text.slice(3, end).trim();
  const result: Record<string, string | number | string[]> = {};

  for (const line of fmText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('-') || trimmed.startsWith(' ')) {
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim();
    // Strip surrounding quotes
    const val = rawVal.replace(/^["']|["']$/g, '');

    if (key === 'tags') {
      result[key] = extractTags(rawVal);
    } else if (key === 'confidence') {
      const num = parseFloat(val);
      result[key] = isNaN(num) ? 0 : num;
    } else {
      result[key] = val;
    }
  }

  return result;
}

function extractTags(raw: string): string[] {
  // Handle inline list: ["a", "b"] or ['a', 'b']
  const matches = raw.match(/["']([^"']+)["']/g);
  if (matches) {
    return matches.map(m => m.replace(/["']/g, ''));
  }
  return [];
}

/**
 * Parse a single extracted memory file into a typed object.
 */
export function parseMemoryFile(filePath: string): ExtractedMemoryFile | null {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }

  const fm = parseFrontmatter(text);
  if (!fm.id || !fm.confidence) return null;

  // Extract title from first heading after frontmatter
  const bodyStart = text.indexOf('---', 3);
  if (bodyStart === -1) return null;
  const body = text.slice(bodyStart + 3).trim();

  const titleMatch = body.match(/^#\s+(.+)/m);
  const title = titleMatch ? titleMatch[1] : path.basename(filePath, '.md');

  // Infer type from filename
  const fname = path.basename(filePath).toLowerCase();
  let memoryType: MemoryType = 'unknown';
  for (const t of ['failure', 'discovery', 'rule', 'workflow', 'pattern'] as const) {
    if (fname.includes(t)) {
      memoryType = t;
      break;
    }
  }

  return {
    id: fm.id as string,
    created: (fm.created as string) || '',
    confidence: fm.confidence as number,
    trigger: (fm.trigger as string) || '',
    tags: (fm.tags as string[]) || [],
    title,
    body,
    sourceFile: filePath,
    memoryType,
  };
}

/**
 * Load all extracted memory files from a directory, filtered by confidence and date.
 */
export function loadExtractedMemories(
  extractedDir: string,
  minConfidence: number = 3.5,
  since?: string,
): ExtractedMemoryFile[] {
  if (!fs.existsSync(extractedDir)) return [];

  const files = fs.readdirSync(extractedDir)
    .filter(f => f.endsWith('.md'))
    .sort();

  const memories: ExtractedMemoryFile[] = [];

  for (const file of files) {
    const mem = parseMemoryFile(path.join(extractedDir, file));
    if (!mem) continue;
    if (mem.confidence < minConfidence) continue;
    if (since && mem.created < since) continue;
    memories.push(mem);
  }

  return memories;
}
