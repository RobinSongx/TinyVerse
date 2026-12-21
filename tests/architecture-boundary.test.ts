import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THIS_FILE = path.resolve(fileURLToPath(import.meta.url));

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.worktrees', '.superpowers', 'coverage']);

function toPosix(filePath: string): string {
  return path.relative(REPO_ROOT, filePath).split(path.sep).join('/');
}

function listFiles(dirPath: string, predicate: (filePath: string) => boolean): string[] {
  if (!fs.existsSync(dirPath)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFiles(fullPath, predicate));
    } else if (entry.isFile() && predicate(fullPath)) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

function listSourceFiles(relDir: string): string[] {
  return listFiles(path.join(REPO_ROOT, relDir), (filePath) =>
    SOURCE_EXTENSIONS.has(path.extname(filePath)),
  );
}

function listPackageJsonFiles(): string[] {
  const rootPkg = path.join(REPO_ROOT, 'package.json');
  const workspacePkgs = ['packages', 'kits', 'apps'].flatMap((dir) =>
    listFiles(path.join(REPO_ROOT, dir), (filePath) => path.basename(filePath) === 'package.json'),
  );
  return [...(fs.existsSync(rootPkg) ? [rootPkg] : []), ...workspacePkgs];
}

function stripCommentsKeepStrings(source: string): string {
  let out = '';
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'template' | 'lineComment' | 'blockComment' = 'normal';

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === 'lineComment') {
      if (ch === '\n') {
        out += '\n';
        state = 'normal';
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (state === 'blockComment') {
      if (ch === '*' && next === '/') {
        out += '  ';
        i += 2;
        state = 'normal';
      } else {
        out += ch === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }

    if (state === 'single' || state === 'double' || state === 'template') {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (ch === quote) {
        state = 'normal';
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      state = 'lineComment';
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      state = 'blockComment';
      continue;
    }
    if (ch === "'") {
      state = 'single';
    } else if (ch === '"') {
      state = 'double';
    } else if (ch === '`') {
      state = 'template';
    }
    out += ch;
    i += 1;
  }

  return out;
}

function extractImportSpecifiers(code: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[^;'"`]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function readPackageDeps(relPackageJson: string): string[] {
  const fullPath = path.join(REPO_ROOT, relPackageJson);
  if (!fs.existsSync(fullPath)) return [];
  const manifest = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, Record<string, string> | undefined>;
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  return sections.flatMap((section) => Object.keys(manifest[section] ?? {}));
}

function readBraceBody(code: string, openBraceIndex: number): { body: string; endIndex: number } {
  let depth = 0;
  let i = openBraceIndex;
  let quote: "'" | '"' | '`' | null = null;

  while (i < code.length) {
    const ch = code[i];
    if (quote !== null) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { body: code.slice(openBraceIndex + 1, i), endIndex: i };
      }
    }
    i += 1;
  }

  return { body: code.slice(openBraceIndex + 1), endIndex: code.length };
}

function extractStepBodies(code: string): string[] {
  const bodies: string[] = [];
  const seenOpenBraces = new Set<number>();
  const blockPatterns = [
    /(?:^|[\s;{},])(?:export\s+)?function\s+step\s*\([^)]*\)\s*(?::[^{;=]+)?\{/g,
    /(?:^|[\s;{},])(?:(?:public|private|protected|static|async|override|readonly)\s+)*step\s*\([^)]*\)\s*(?::[^{;=]+)?\{/g,
    /(?:^|[\s;{},.])step\s*[:=]\s*(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*(?::[^=;]+)?=>\s*\{/g,
  ];

  for (const pattern of blockPatterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      const openBraceIndex = match.index + match[0].length - 1;
      if (seenOpenBraces.has(openBraceIndex)) continue;
      seenOpenBraces.add(openBraceIndex);
      const { body } = readBraceBody(code, openBraceIndex);
      bodies.push(body);
    }
  }

  const conciseArrowPattern =
    /(?:^|[\s;{},.])step\s*[:=]\s*(?:async\s+)?(?:\([^)]*\)|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*(?::[^=;]+)?=>\s*(?!\{)([^;,\n}]+)/g;
  let arrowMatch: RegExpExecArray | null;
  while ((arrowMatch = conciseArrowPattern.exec(code)) !== null) {
    bodies.push(arrowMatch[1]);
  }

  return bodies;
}

describe('TinyVerse architecture boundary guard', () => {
  it('forbids DOM, React, and Three.js imports inside packages/schema', () => {
    const violations: string[] = [];
    const forbiddenDepPattern = /^(?:react|react-dom|@types\/react|@types\/react-dom|three|@types\/three|@tinyverse\/engine|@tinyverse\/elements|@tinyverse\/kit-)/;
    for (const dep of readPackageDeps('packages/schema/package.json')) {
      if (forbiddenDepPattern.test(dep)) {
        violations.push(`packages/schema/package.json: forbidden dependency "${dep}"`);
      }
    }

    const forbiddenImportPattern = /^(?:react|react-dom|three|@tinyverse\/engine|@tinyverse\/elements|@tinyverse\/kit-)(?:\/|$)/;
    const forbiddenDomGlobalPattern = /\b(?:window|document|HTMLElement|HTMLCanvasElement|HTMLImageElement|SVGElement|navigator|localStorage|sessionStorage|requestAnimationFrame|createImageBitmap)\b/;

    for (const file of listSourceFiles('packages/schema/src')) {
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      const rel = toPosix(file);
      for (const spec of extractImportSpecifiers(code)) {
        if (forbiddenImportPattern.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
        }
      }
      const domMatch = code.match(forbiddenDomGlobalPattern);
      if (domMatch) {
        violations.push(`${rel}: forbidden DOM global "${domMatch[0]}"`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids React, kits/*, and apps/* imports inside packages/engine', () => {
    const violations: string[] = [];
    const forbiddenDepPattern = /^(?:react|react-dom|@types\/react|@types\/react-dom|@tinyverse\/kit-|@tinyverse\/studio)/;
    for (const dep of readPackageDeps('packages/engine/package.json')) {
      if (forbiddenDepPattern.test(dep)) {
        violations.push(`packages/engine/package.json: forbidden dependency "${dep}"`);
      }
    }

    const forbiddenImportPattern = /^(?:react|react-dom|@tinyverse\/kit-|@tinyverse\/studio)(?:\/|$)|(?:^|\/)(?:kits|apps)\//;
    for (const file of listSourceFiles('packages/engine/src')) {
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      const rel = toPosix(file);
      for (const spec of extractImportSpecifiers(code)) {
        if (forbiddenImportPattern.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('encapsulates three/tsl strictly inside packages/engine/src/materials', () => {
    const violations: string[] = [];
    const allFiles = [
      ...listSourceFiles('packages'),
      ...listSourceFiles('kits'),
      ...listSourceFiles('apps'),
    ];

    for (const file of allFiles) {
      const rel = toPosix(file);
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      const insideMaterials = rel.startsWith('packages/engine/src/materials/');
      const insideEngineSrc = rel.startsWith('packages/engine/src/');

      for (const spec of extractImportSpecifiers(code)) {
        if (spec === 'three/tsl' || spec.startsWith('three/tsl/')) {
          if (!insideMaterials) {
            violations.push(`${rel}: "three/tsl" must only be imported inside packages/engine/src/materials/`);
          }
        }
        if (!insideEngineSrc && /engine\/src\/materials(?:\/|$)/.test(spec)) {
          violations.push(`${rel}: forbidden internal materials import "${spec}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids legacy shaders, compute shaders, and deprecated async render APIs across packages/engine', () => {
    const violations: string[] = [];
    const forbiddenApis: Array<{ label: string; pattern: RegExp }> = [
      { label: 'ShaderMaterial', pattern: /\bShaderMaterial\b/ },
      { label: 'RawShaderMaterial', pattern: /\bRawShaderMaterial\b/ },
      { label: 'onBeforeCompile', pattern: /\bonBeforeCompile\b/ },
      { label: 'compute(', pattern: /(?<![a-zA-Z0-9_$])compute\s*\(/ },
      { label: 'renderAsync(', pattern: /\brenderAsync\s*\(/ },
      { label: 'computeAsync(', pattern: /\bcomputeAsync\s*\(/ },
    ];

    const files = [
      ...listSourceFiles('packages'),
      ...listSourceFiles('kits'),
      ...listSourceFiles('apps'),
    ];

    for (const file of files) {
      const rel = toPosix(file);
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      for (const { label, pattern } of forbiddenApis) {
        if (pattern.test(code)) {
          violations.push(`${rel}: forbidden API "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids wall-clock reads inside deterministic step(dtSeconds) methods', () => {
    const violations: string[] = [];
    const wallClockPattern = /\b(?:Date|performance)\.now\s*\(/;

    for (const file of listSourceFiles('packages/engine/src')) {
      const rel = toPosix(file);
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      for (const body of extractStepBodies(code)) {
        const match = body.match(wallClockPattern);
        if (match) {
          violations.push(`${rel}: forbidden wall-clock read "${match[0]}" inside step(...)`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids SaaS auth/billing/credit code anywhere in the open-source repo', () => {
    const violations: string[] = [];
    const forbiddenPatterns: Array<{ label: string; pattern: RegExp }> = [
      { label: '@supabase/supabase-js', pattern: /@supabase\/supabase-js/ },
      { label: 'credit_ledger', pattern: /\bcredit_ledger\b/ },
      { label: 'creem webhook', pattern: /creem[-_\s/]*webhook/i },
      { label: 'CREEM secret/key', pattern: /\bCREEM_(?:API_KEY|WEBHOOK_SECRET)\b/ },
      { label: 'SUPABASE env key', pattern: /\bSUPABASE_(?:URL|ANON_KEY|SERVICE_ROLE_KEY)\b/ },
    ];

    const sourceFiles = [
      ...listSourceFiles('packages'),
      ...listSourceFiles('kits'),
      ...listSourceFiles('apps'),
      ...listSourceFiles('tests'),
    ].filter((filePath) => path.resolve(filePath) !== THIS_FILE);

    for (const file of sourceFiles) {
      const rel = toPosix(file);
      const code = stripCommentsKeepStrings(fs.readFileSync(file, 'utf8'));
      for (const { label, pattern } of forbiddenPatterns) {
        if (pattern.test(code)) {
          violations.push(`${rel}: forbidden SaaS reference "${label}"`);
        }
      }
    }

    const envExamplePath = path.join(REPO_ROOT, '.env.example');
    const configFiles = [
      ...listPackageJsonFiles(),
      ...(fs.existsSync(envExamplePath) ? [envExamplePath] : []),
    ];

    for (const cfgFile of configFiles) {
      const rel = toPosix(cfgFile);
      const raw = fs.readFileSync(cfgFile, 'utf8');
      for (const { label, pattern } of forbiddenPatterns) {
        if (pattern.test(raw)) {
          violations.push(`${rel}: forbidden SaaS reference "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
