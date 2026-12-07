import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export function artifactFingerprint(change, artifacts) {
  const root = realpathSync(change);
  const hash = createHash('sha256');
  for (const [name, value] of Object.entries(artifacts).sort(([a], [b]) => a.localeCompare(b))) {
    const paths = Array.isArray(value) ? value : [value];
    if (!paths.length) throw new Error(`Artifact ${name} needs at least one path`);
    for (const path of paths) {
      if (typeof path !== 'string' || !path.trim() || isAbsolute(path)) {
        throw new Error(`Invalid artifact path for ${name}`);
      }
      const target = resolve(root, path);
      if (!existsSync(target)) return null;
      const resolved = realpathSync(target);
      const rel = relative(root, resolved);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new Error(`Artifact ${name} must be inside its root directory`);
      }
      const content = readFileSync(resolved);
      hash.update(JSON.stringify([name, path, content.length]));
      hash.update(content);
    }
  }
  return hash.digest('hex');
}

// The CRD lives outside the journey record's folder; `artifactRoot` is relative to that folder.
export function specRoot(state, change, artifactRoot = state.artifactRoot) {
  return artifactRoot ? resolve(change, artifactRoot) : change;
}
