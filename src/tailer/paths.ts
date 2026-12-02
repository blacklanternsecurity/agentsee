import { realpath } from "fs/promises";
import { basename, dirname, join, resolve, sep } from "path";
import { homedir } from "os";

/**
 * Directories agentsee may read transcripts from (and delete them in).
 *
 * Hook events carry a `transcript_path` chosen by whoever sends the request, so
 * it is never trusted as-is: it must resolve, after following symlinks, to a
 * `.jsonl` file inside one of these roots. These are the same places
 * discovery.ts scans.
 */
function transcriptRoots(): string[] {
  const roots = [join(homedir(), ".claude", "projects")];
  if (process.env.CLAUDE_CONFIG_DIR) {
    roots.push(join(process.env.CLAUDE_CONFIG_DIR, "projects"));
  }
  roots.push(`/tmp/claude-${process.getuid?.() ?? 1000}`);
  return roots;
}

async function real(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

async function insideRoots(p: string): Promise<boolean> {
  for (const root of transcriptRoots()) {
    const r = await real(root);
    if (r && p.startsWith(r + sep)) return true;
  }
  return false;
}

/**
 * Validate a transcript path. Both the entry itself (its directory, with
 * symlinks resolved) and what it finally points to must be inside an allowed
 * root, and the final target must be a `.jsonl` file.
 *
 * Returns the entry path (not its target), so that removing an agent found
 * through a tasks/*.output symlink still deletes only that symlink, as before.
 * Returns null for anything else.
 */
export async function resolveTranscriptPath(p: unknown): Promise<string | null> {
  if (typeof p !== "string" || p.length === 0 || p.includes("\0")) return null;
  const abs = resolve(p);
  const dir = await real(dirname(abs));
  if (!dir) return null;
  const entry = join(dir, basename(abs));
  if (!(await insideRoots(entry))) return null;
  // The file may not exist yet (a new session): then the entry is the target.
  const target = (await real(entry)) ?? entry;
  if (!target.endsWith(".jsonl") || !(await insideRoots(target))) return null;
  return entry;
}
