import { readFileSync } from 'node:fs';

// Reads `.claude/design-system.config.md`: sections are headings, facts are table rows `| key | value | notes |`.
// Skills look values up by section and key, never by position.
export function readConfig(text) {
  const sections = {};
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (heading) { current = heading[1]; sections[current] ??= {}; continue; }
    if (!current || !line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
    if (cells.length < 2 || /^-+$/.test(cells[0].replace(/[:\s]/g, '')) || /^(Key|Rule|Tag)$/.test(cells[0])) continue;
    const key = cells[0].replace(/^`|`$/g, '');
    sections[current][key] = cells.slice(1);
  }
  return sections;
}

export function readConfigFile(path) {
  return readConfig(readFileSync(path, 'utf8'));
}

// The first value cell; an empty cell or a dash means the value is not set.
export function configValue(config, section, key) {
  const cell = config[section]?.[key]?.[0];
  if (cell === undefined || cell === '' || cell === '—') return null;
  return cell.replace(/^`|`$/g, '');
}
