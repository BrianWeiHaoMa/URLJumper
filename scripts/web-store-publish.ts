// Atomically stages and publishes generated Web Store media on the repository filesystem.
// Preserves non-generated entries (such as listing.md) and directory permissions, and swaps the
// completed directory atomically via `mv -T --exchange --no-copy` (falling back to rollback-guarded
// same-filesystem rename on older coreutils without `--exchange`).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface PublishWebStoreMediaOptions {
  outDir: string;
  expectedFiles: readonly string[];
  writeAssets(stageDir: string): Promise<void> | void;
  /** Optional test seam invoked after staging and validation, immediately before the atomic swap. */
  beforeSwap?(stageDir: string): Promise<void> | void;
}

let cachedSupportsExchange: boolean | undefined;

function mvSupportsExchange(): boolean {
  if (cachedSupportsExchange === undefined) {
    const probe = spawnSync('mv', ['--help'], { encoding: 'utf8' });
    cachedSupportsExchange = probe.status === 0 && probe.stdout.includes('--exchange');
  }
  return cachedSupportsExchange;
}

export async function publishWebStoreMedia({
  outDir,
  expectedFiles,
  writeAssets,
  beforeSwap,
}: PublishWebStoreMediaOptions): Promise<void> {
  const parentDir = path.dirname(outDir);
  fs.mkdirSync(parentDir, { recursive: true });
  // Stage beside outDir on the same filesystem so directory exchange never hits EXDEV.
  const stageDir = fs.mkdtempSync(path.join(parentDir, '.web-store-stage-'));
  const expectedSet = new Set(expectedFiles);
  let backupDir: string | undefined;
  try {
    await writeAssets(stageDir);

    for (const file of expectedFiles) {
      const stagedPath = path.join(stageDir, file);
      if (!fs.existsSync(stagedPath) || fs.statSync(stagedPath).size === 0) {
        throw new Error(`staged media file is missing or empty: ${file}`);
      }
      fs.chmodSync(stagedPath, 0o644);
    }

    // Copy preserved non-generated entries (e.g. listing.md) right before the swap to minimize the edit window.
    const targetMode = fs.existsSync(outDir) ? fs.statSync(outDir).mode & 0o777 : 0o755;
    if (fs.existsSync(outDir)) {
      for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
        if (expectedSet.has(entry.name)) continue;
        fs.cpSync(path.join(outDir, entry.name), path.join(stageDir, entry.name), { recursive: true });
      }
    }
    fs.chmodSync(stageDir, targetMode);

    await beforeSwap?.(stageDir);

    if (!fs.existsSync(outDir)) {
      fs.renameSync(stageDir, outDir);
    } else if (mvSupportsExchange()) {
      execFileSync('mv', ['-T', '--exchange', '--no-copy', stageDir, outDir]);
    } else {
      // Fallback for GNU coreutils < 9.5 (e.g. Ubuntu 24.04): move live outDir aside, swap stageDir in, roll back on error.
      backupDir = `${stageDir}.backup`;
      fs.renameSync(outDir, backupDir);
      try {
        fs.renameSync(stageDir, outDir);
      } catch (swapError) {
        if (!fs.existsSync(outDir) && fs.existsSync(backupDir)) {
          fs.renameSync(backupDir, outDir);
        }
        throw swapError;
      }
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
    if (backupDir) fs.rmSync(backupDir, { recursive: true, force: true });
  }
}
