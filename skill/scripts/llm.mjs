#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCrd } from './crd.mjs';

// The llm-readable file for one component (Prism's per-component `.llm.json`).
// Props, options and the import come from the TypeScript code; purpose, usage, gotchas, accessibility and related
// components come from the CRD. Nothing here writes examples: they must be real code and the project's build compiles them.

const categoryByCrdCategory = { forms: 'form-control', actions: 'actions', overlays: 'overlay', overlay: 'overlay', navigation: 'navigation', feedback: 'feedback', layout: 'layout', content: 'content', 'data-display': 'data-display' };

function loadTypeScript(root) {
  for (const base of [resolve(root, 'package.json'), import.meta.url]) {
    try {
      const ts = createRequire(base)('typescript');
      if (typeof ts.createProgram === 'function' && ts.JsxEmit) return ts;
    } catch { /* try the next place */ }
  }
  throw new Error('TypeScript is needed to read the component\'s props. Install TypeScript 5.x in the project: the compiler API this reads is not in TypeScript 7.');
}

// The shipped file is for consumers, not for the CRD's numbering: drop "(F7)" style references. Inline mentions are left for review.
const noIds = (text) => text.replace(/\s*\((?:[FSBCAI]\d+(?:\s*(?:,|and|to)\s*)?)+\)/g, '').replace(/\s{2,}/g, ' ').trim();
const ID = /\b[FSBCAI]\d{1,2}\b/;
export const idMentions = (json) => JSON.stringify(json).match(new RegExp(ID.source, 'g')) ?? [];

const sentence = (text, max = 320) => {
  const clean = noIds(text.replace(/\s+/g, ' ').trim());
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
};

function bulletsAfter(section, heading) {
  const match = new RegExp(`\\*\\*${heading}:?\\*\\*:?([\\s\\S]*?)(?=\\n\\*\\*[^\\n]+\\*\\*|\\n## |\\n---|$)`).exec(section);
  if (!match) return [];
  return match[1].split(/\n(?=\s*[-*]\s)/).map((item) => item.replace(/^\s*[-*]\s+/, '').replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
}

function gotchas(section) {
  const match = /## Gotchas([\s\S]*?)(?=\n## |\n---|$)/.exec(section);
  if (!match) return [];
  return match[1].split(/\n(?=\s*[-*]\s)/).map((item) => item.replace(/^\s*[-*]\s+/, '').replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
}

// A statement keeps its words but loses its ID: the shipped file is for consumers, not for the CRD's numbering.
function accessibilityOf(crd) {
  return crd.statements.filter((statement) => statement.concern === 'A').map((statement) => noIds(statement.text.replace(/\[review\]\s*/, '').trim()));
}

export function relatedOf(section1) {
  const children = /\*\*Children:\*\*\s*([^\n]+(?:\n(?!\*\*|##|\n)[^\n]+)*)/.exec(section1)?.[1] ?? '';
  const names = children.replace(/\([^)]*\)/g, '').split(/,|\band\b|;/).map((part) => part.replace(/\bin the component library\b.*$/i, '').replace(/[.*]/g, '').trim()).filter((part) => /^[A-Z][A-Za-z0-9 ]*$/.test(part) && !/^(none|n\/a|nothing)$/i.test(part));
  return [...new Set(names.map((name) => name.replace(/\s+/g, '')))];
}

export function propsFromCode({ file, root = process.cwd(), componentName }) {
  const ts = loadTypeScript(root);
  const program = ts.createProgram([resolve(file)], {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, skipLibCheck: true, noEmit: true, allowJs: false,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(resolve(file));
  if (!source) throw new Error(`Cannot read ${file}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  const exports = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : [];
  const wanted = (componentName ?? basename(file).replace(/\.[tj]sx?$/, '')).toLowerCase();
  const candidates = exports.filter((symbol) => {
    const type = checker.getTypeOfSymbolAtLocation(symbol, source);
    return type.getCallSignatures().length > 0;
  });
  const component = candidates.find((symbol) => symbol.name.toLowerCase() === wanted) ?? candidates.find((symbol) => /^[A-Z]/.test(symbol.name));
  if (!component) throw new Error(`No exported component found in ${file}`);

  const signature = checker.getTypeOfSymbolAtLocation(component, source).getCallSignatures()[0];
  const parameter = signature.getParameters()[0];
  const propsType = parameter ? checker.getTypeOfSymbolAtLocation(parameter, parameter.valueDeclaration ?? source) : null;

  // Defaults come from destructuring initialisers anywhere in the file: `{ size = "large" }`. A name with two different defaults is left out.
  const defaults = new Map();
  const visit = (node) => {
    if (ts.isBindingElement(node) && node.initializer && ts.isIdentifier(node.name)) {
      const name = (node.propertyName ?? node.name).getText();
      const value = node.initializer.getText();
      defaults.set(name, defaults.has(name) && defaults.get(name) !== value ? null : value);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const props = {};
  const options = {};
  for (const symbol of propsType ? checker.getPropertiesOfType(propsType) : []) {
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
    const optional = Boolean(symbol.flags & ts.SymbolFlags.Optional);
    const type = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(symbol, declaration ?? source));
    // The type as the author wrote it (ReactNode), not the compiler's expansion of it.
    const written = declaration && ts.isPropertySignature(declaration) && declaration.type ? declaration.type.getText().replace(/\s+/g, ' ') : null;
    const text = written ?? checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
    const doc = ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s+/g, ' ').trim();
    const fallback = defaults.get(symbol.name);
    const entry = { type: text, ...(optional ? { required: false } : { required: true }), ...(fallback ? { default: fallback.replace(/^["']|["']$/g, '') } : {}), description: doc || '' };
    props[symbol.name] = entry;
    if (type.isUnion() && type.types.every((member) => member.isStringLiteral())) {
      options[symbol.name] = { type: 'enum', values: type.types.map((member) => member.value), ...(fallback ? { default: fallback.replace(/^["']|["']$/g, '') } : {}), description: doc || '' };
    }
  }
  return { name: component.name, props, options };
}

export function draftLlm({ crdText, componentFile, root = process.cwd(), packageName, category, componentName }) {
  const crd = parseCrd(crdText);
  const code = propsFromCode({ file: componentFile, root, componentName });
  const purpose = /## Purpose\s*\n([\s\S]*?)(?=\n## |\n# |$)/.exec(crd.sections['1'] ?? '')?.[1] ?? '';
  const guidance = crd.sections['4'] ?? '';
  const when = bulletsAfter(guidance, 'When to use');
  const avoid = bulletsAfter(guidance, 'When not to use');
  const guidelines = [...bulletsAfter(guidance, 'Patterns'), ...bulletsAfter(guidance, 'Content'), ...gotchas(guidance)];
  const crdCategory = crd.frontMatter.category;
  const accessibility = accessibilityOf(crd);
  return {
    name: code.name,
    description: sentence(purpose),
    category: category ?? categoryByCrdCategory[crdCategory] ?? crdCategory ?? '',
    import: { package: packageName ?? '', namedExport: code.name },
    ...(Object.keys(code.options).length ? { options: code.options } : {}),
    props: code.props,
    usage: {
      when: noIds(when.join(' ')),
      avoid: noIds(avoid.join(' ')),
      guidelines: guidelines.map(noIds),
    },
    ...(accessibility.length ? { accessibility: { requirements: accessibility } } : {}),
    // Examples must be real code that compiles. Write them from the stories; the project's build rejects wrong ones.
    examples: [],
    relatedComponents: relatedOf(crd.sections['1'] ?? ''),
  };
}

export function checkLlm({ crdText, json, componentFile, root = process.cwd(), indexFile, componentName }) {
  const problems = [];
  const warnings = [];
  for (const key of ['name', 'description', 'category', 'import', 'examples']) {
    if (json[key] === undefined || json[key] === '' || json[key] === null) problems.push(`Missing "${key}".`);
  }
  if (json.import && (!json.import.package || !json.import.namedExport)) problems.push('"import" needs a package and a namedExport.');
  if (Array.isArray(json.examples) && json.examples.length === 0) problems.push('No examples. Add at least one real example; the project build compiles them.');
  const code = propsFromCode({ file: componentFile, root, componentName });
  if (json.name && json.name !== code.name) problems.push(`"name" is ${json.name} but the component is ${code.name}.`);
  for (const [name, entry] of Object.entries(json.props ?? {})) {
    const real = code.props[name];
    if (!real) { problems.push(`Prop "${name}" is not a prop of ${code.name}.`); continue; }
    if (entry.required !== undefined && Boolean(entry.required) !== real.required) problems.push(`Prop "${name}": required is ${entry.required} in the file but ${real.required} in the code.`);
  }
  for (const name of Object.keys(code.props)) {
    if (!(name in (json.props ?? {}))) warnings.push(`Prop "${name}" exists in the code but is not documented.`);
  }
  for (const name of Object.keys(json.options ?? {})) {
    if (!code.props[name]) problems.push(`Option "${name}" is not a prop of ${code.name}.`);
  }
  const leftovers = [...new Set(idMentions(json))];
  if (leftovers.length) warnings.push(`The file mentions CRD IDs (${leftovers.join(', ')}). Reword them for consumers.`);
  if (indexFile) {
    const index = readFileSync(indexFile, 'utf8');
    for (const related of json.relatedComponents ?? []) {
      if (!new RegExp(`\\b${related}\\b`).test(index)) warnings.push(`Related component "${related}" is not exported by ${basename(indexFile)}.`);
    }
  }
  if (crdText) {
    const crd = parseCrd(crdText);
    const aCount = crd.statements.filter((statement) => statement.concern === 'A').length;
    const written = json.accessibility ? Object.values(json.accessibility).flat().length : 0;
    if (aCount && !written) warnings.push(`The CRD has ${aCount} accessibility statements; the file has no accessibility section.`);
  }
  return { ok: problems.length === 0, problems, warnings };
}

function option(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function main(argv) {
  const [command, crdFile, ...rest] = argv;
  if (!['draft', 'check'].includes(command) || !crdFile) {
    console.log(`Usage:
  llm.mjs draft <crd> --component <file.tsx> [--package <name>] [--category <value>] [--root <dir>] [--out <file>]
  llm.mjs check <crd> --component <file.tsx> --file <name.llm.json> [--index <index.ts>] [--root <dir>]
draft   Writes the llm-readable file: props, options and import from the code, the rest from the CRD. Examples are left empty.
check   Compares an existing file with the code and the CRD. Exits 1 when it finds a problem.`);
    process.exitCode = command ? 1 : 0;
    return;
  }
  const componentFile = option(rest, '--component');
  if (!componentFile) throw new Error('--component <file.tsx> is required');
  const root = resolve(option(rest, '--root') ?? process.cwd());
  const crdText = readFileSync(resolve(crdFile), 'utf8');
  if (command === 'draft') {
    const draft = draftLlm({ crdText, componentFile, root, packageName: option(rest, '--package'), category: option(rest, '--category') });
    const left = [...new Set(idMentions(draft))];
    if (left.length) console.error(`Review: the draft still mentions CRD IDs (${left.join(', ')}). Reword them for consumers.`);
    const text = `${JSON.stringify(draft, null, 2)}\n`;
    const out = option(rest, '--out');
    if (out) {
      if (existsSync(resolve(out))) throw new Error(`${out} already exists. Review it and edit it by hand, or delete it to draft again.`);
      writeFileSync(resolve(out), text);
      console.log(`Wrote ${out}. Add real examples, then run check.`);
    } else process.stdout.write(text);
  } else {
    const file = option(rest, '--file');
    if (!file) throw new Error('--file <name.llm.json> is required');
    const result = checkLlm({ crdText, json: JSON.parse(readFileSync(resolve(file), 'utf8')), componentFile, root, indexFile: option(rest, '--index') ? resolve(option(rest, '--index')) : undefined });
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
