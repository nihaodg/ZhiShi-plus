/**
 * Filesystem utilities — centralizes patterns that have platform-specific quirks.
 *
 * This file belongs to the "pit of success" family (alongside local_http / process_cmd /
 * proxy_config in Rust): call sites default to the correct behavior without each author
 * needing to remember the underlying trap.
 */

import {
    copyFileSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readlinkSync,
    rmdirSync,
    statSync,
    symlinkSync,
    unlinkSync,
} from 'fs';
import type { Dirent } from 'fs';
import { mkdir } from 'fs/promises';
import { join } from 'path';

/**
 * Ensure a directory exists, creating parents as needed. Safe to call when the directory
 * already exists — works uniformly across platform/runtime combinations.
 *
 * Replaces the bare `mkdirSync(dir, { recursive: true })` pattern. Three concerns unified:
 *
 * 1. **Node.js semantics**: `{ recursive: true }` is documented as idempotent — silent
 *    no-op when the target already exists. Most hot paths depend on this.
 * 2. **Bun on Windows quirk**: Bun's `mkdirSync({ recursive: true })` on Windows throws
 *    `EEXIST` when the directory already exists, contrary to Node.js semantics. This
 *    broke `syncProjectUserConfig()` (and hence every Agent Channel / Telegram bot
 *    message on Windows) until the helper swallows it. Any recursive mkdir in code
 *    hit by an active Bun-Windows session is liable to the same crash — hence the
 *    centralized fix.
 *    See PR #91 / issue report; tracked upstream in oven-sh/bun.
 * 3. **Real errors propagate**: only `EEXIST` is swallowed. `EACCES`, `EPERM`, `ENOSPC`,
 *    missing grandparent, read-only filesystem etc. all throw as expected — callers
 *    keep their normal failure signaling.
 *
 * ⚠️ Do NOT use as a lock-directory primitive (mkdir-as-mutex pattern). Lock dirs
 * WANT `EEXIST` to throw so the caller knows another process holds the lock. For
 * those, call `mkdirSync(path, { mode: 0o700 })` directly (no `recursive` flag).
 */
export function ensureDirSync(path: string): void {
    try {
        mkdirSync(path, { recursive: true });
    } catch (err) {
        // Only EEXIST is a Bun-Windows false alarm. Everything else is a real failure
        // (permissions, disk full, invalid path) and must not be swallowed.
        if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') return;
        throw err;
    }
}

/**
 * Async equivalent of {@link ensureDirSync}. Uses `fs/promises.mkdir` under the hood.
 * Same EEXIST-swallowing semantics — safe against the same Bun-on-Windows quirk that
 * afflicts the sync variant.
 */
export async function ensureDir(path: string): Promise<void> {
    try {
        await mkdir(path, { recursive: true });
    } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') return;
        throw err;
    }
}

/**
 * Does this `readdirSync` entry denote a directory we should descend into —
 * including directory-pointing symlinks and Windows junctions?
 *
 * Replaces the bare `entry.isDirectory()` check. Two traps unified:
 *
 * 1. **Windows junction / reparse point**: `Dirent.isDirectory()` returns
 *    `false` for junctions on some Node.js & Bun versions (the reparse bit
 *    takes precedence over the directory bit in the dirent attrs). Users
 *    who mount a skills hub via `mklink /J` silently vanish from scans that
 *    rely on `isDirectory()` alone. Issue #104 and friends.
 * 2. **POSIX symlink-to-dir**: `Dirent.isDirectory()` also returns `false`
 *    for symlinks (which is documented), but we want to follow them in the
 *    same places Claude Code's `ripgrep --follow` would.
 *
 * The cost is one `statSync()` per symlink-ish entry, which is effectively
 * free compared to the `readFile` calls the caller is about to do.
 *
 * Returns `false` (not a directory we should descend into) for:
 *   - regular files and file-typed entries
 *   - symlinks whose target is a regular file (statSync succeeds, isDirectory=false)
 *   - broken links, EACCES on the target, ENOENT races (statSync throws → caught)
 * The caller still owns ENOTDIR handling on their subsequent `readdirSync(absPath)`
 * — returning true here only promises "looks like a directory at stat time".
 *
 * When your caller *recurses* (e.g. `agent-loader.ts::walkMarkdown`), pair
 * this with a `realpathSync` visited-set to stop symlink cycles from
 * exploding into O(branch^depth) work. Non-recursive callers don't need that.
 */
export function isDirEntry(entry: Dirent, absPath: string): boolean {
    if (entry.isDirectory()) return true;
    if (!entry.isSymbolicLink()) return false;
    try {
        return statSync(absPath).isDirectory();
    } catch {
        // Broken link, EACCES, ENOENT, etc. — treat as non-directory.
        return false;
    }
}

/**
 * Recursively copy a directory tree without `fs.cpSync`.
 *
 * Why not `cpSync`: Node 24 on Windows **terminates the process** (exit 127,
 * no catchable JS exception) when a recursive `cpSync` source path contains
 * non-ASCII characters — observed with `C:\Users\xu\Desktop\项目重构\...`;
 * the same tree copied from an ASCII path succeeds. Environment recipe and
 * tool-skill seeding run from the install path, where Chinese user names
 * and install directories are common, so the native crash surface must be
 * avoided. Per-entry `copyFileSync` is unaffected.
 *
 * Keeps the synchronous contract (callers and unit tests rely on it).
 * Symlinks are recreated as links rather than followed; a link that cannot
 * be recreated (e.g. platform restriction, existing target) is skipped so
 * it does not block the rest of the tree.
 *
 * On failure the partially written `dst` is removed before rethrowing, so
 * callers that back up the old version can `rename` it back — on Windows
 * renaming onto an existing directory fails.
 */
export function copyDirRecursiveSync(src: string, dst: string): void {
    mkdirSync(dst, { recursive: true });
    try {
        for (const entry of readdirSync(src, { withFileTypes: true })) {
            const from = join(src, entry.name);
            const to = join(dst, entry.name);
            const stat = lstatSync(from);
            if (stat.isSymbolicLink()) {
                try {
                    symlinkSync(readlinkSync(from), to);
                } catch {
                    // Platform restriction or target exists: skip this link.
                }
                continue;
            }
            if (stat.isDirectory()) {
                copyDirRecursiveSync(from, to);
                continue;
            }
            if (stat.isFile()) {
                copyFileSync(from, to);
            }
        }
    } catch (err) {
        removeDirRecursiveSync(dst);
        throw err;
    }
}

/**
 * Recursively remove a directory without following symlinks (and without
 * the recursive `std::filesystem` code path avoided by
 * {@link copyDirRecursiveSync}). Best-effort: per-entry failures are
 * skipped, and the final `rmdir` failure leaves the remaining directory in
 * place rather than throwing.
 */
export function removeDirRecursiveSync(dir: string): void {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const target = join(dir, entry.name);
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
            removeDirRecursiveSync(target);
            continue;
        }
        try {
            unlinkSync(target);
        } catch {
            // Broken link or locked entry: keep cleaning the rest.
        }
    }
    try {
        rmdirSync(dir);
    } catch {
        // Non-empty or undeletable: leave the remainder for the caller.
    }
}
