// Validates a release tag against manifest.config.ts (and optionally dist/manifest.json) and extracts
// a unique, non-blank CHANGELOG.md section for that version. Uses only Node built-ins so it can run
// before `npm ci` in .github/workflows/release.yml.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');

/** Reads the static `version` string from `manifest.config.ts` without loading external packages. */
export function parseManifestConfigVersion(source: string): string {
  const match = source.match(/\bversion\s*:\s*['"]([^'"]+)['"]/);
  if (!match) throw new Error('manifest.config.ts does not declare a static version string');
  return match[1]!;
}

/**
 * Extracts the single non-blank `## <version>` section from `changelog`.
 * Ignores headings inside fenced code blocks and rejects missing, duplicate, or whitespace-only sections.
 */
export function extractChangelogSection(changelog: string, version: string): string {
  const lines = changelog.split(/\r?\n/);
  const matches: number[] = [];
  const headingIndices: number[] = [];
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (fence === null) {
        fence = { char: marker[0]!, length: marker.length };
      } else if (marker[0] === fence.char && marker.length >= fence.length && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
        fence = null;
      }
      continue;
    }
    if (fence !== null) continue;
    const heading = line.match(/^\s{0,3}##\s+(\S+)/);
    if (heading) {
      headingIndices.push(i);
      if (heading[1] === version) matches.push(i);
    }
  }
  if (matches.length === 0) {
    throw new Error(`CHANGELOG.md has no section headed '## ${version}'`);
  }
  if (matches.length > 1) {
    throw new Error(`CHANGELOG.md has ${matches.length} sections headed '## ${version}'; expected exactly 1`);
  }
  const start = matches[0]! + 1;
  const nextHeading = headingIndices.find((idx) => idx > matches[0]!);
  const end = nextHeading ?? lines.length;
  const body = lines.slice(start, end).join('\n').trim();
  if (body.length === 0) {
    throw new Error(`CHANGELOG.md section '## ${version}' is blank`);
  }
  return body + '\n';
}

export interface ValidateReleaseOptions {
  tag: string;
  manifestConfigPath?: string;
  changelogPath?: string;
  distManifestPath?: string;
  notesOutPath?: string;
}

export function validateRelease({
  tag,
  manifestConfigPath = path.join(root, 'manifest.config.ts'),
  changelogPath = path.join(root, 'CHANGELOG.md'),
  distManifestPath,
  notesOutPath,
}: ValidateReleaseOptions): { version: string; notes: string } {
  if (!tag.startsWith('v') || tag.length < 2) {
    throw new Error(`release tag '${tag}' must start with 'v' followed by the version`);
  }
  const tagVersion = tag.slice(1);
  const configVersion = parseManifestConfigVersion(fs.readFileSync(manifestConfigPath, 'utf8'));
  if (tag !== `v${configVersion}`) {
    throw new Error(`the tag is ${tag} but manifest.config.ts has version ${configVersion}`);
  }
  if (distManifestPath !== undefined) {
    const distManifest = JSON.parse(fs.readFileSync(distManifestPath, 'utf8')) as { version?: unknown };
    if (distManifest.version !== tagVersion) {
      throw new Error(`the tag is ${tag} but ${distManifestPath} has version ${String(distManifest.version)}`);
    }
  }
  const notes = extractChangelogSection(fs.readFileSync(changelogPath, 'utf8'), tagVersion);
  if (notesOutPath !== undefined) {
    fs.writeFileSync(notesOutPath, notes, 'utf8');
  }
  return { version: tagVersion, notes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, notesOutPath, distManifestPath] = process.argv.slice(2);
  if (!tag) {
    throw new Error('usage: node scripts/validate-release.ts <tag> [notes-out-path] [dist-manifest-path]');
  }
  const { version } = validateRelease({ tag, notesOutPath, distManifestPath });
  console.log(`Validated release tag ${tag} (version ${version})`);
}
