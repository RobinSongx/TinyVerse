import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THIS_FILE = path.resolve(fileURLToPath(import.meta.url));

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.worktrees', '.superpowers', 'coverage']);

const FORBIDDEN_DOM_GLOBALS = new Set([
  'window',
  'document',
  'HTMLElement',
  'HTMLCanvasElement',
  'HTMLImageElement',
  'SVGElement',
  'navigator',
  'localStorage',
  'sessionStorage',
  'requestAnimationFrame',
  'createImageBitmap',
]);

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

function parseSourceFile(filePath: string, content?: string): ts.SourceFile {
  const text = content ?? fs.readFileSync(filePath, 'utf8');
  const ext = path.extname(filePath).toLowerCase();
  const scriptKind =
    ext === '.tsx'
      ? ts.ScriptKind.TSX
      : ext === '.jsx'
        ? ts.ScriptKind.JSX
        : ext === '.js' || ext === '.mjs' || ext === '.cjs'
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
  return ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, scriptKind);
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

function readPackageDeps(relPackageJson: string): string[] {
  const fullPath = path.join(REPO_ROOT, relPackageJson);
  if (!fs.existsSync(fullPath)) return [];
  const manifest = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >;
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  return sections.flatMap((section) => Object.keys(manifest[section] ?? {}));
}

function extractImportSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];

  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    } else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const [firstArg] = node.arguments;
      if (ts.isStringLiteralLike(firstArg)) {
        const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isDynamicImport || isRequire) {
          specifiers.push(firstArg.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return specifiers;
}

function getPropertyNameText(name: ts.PropertyName | undefined): string | null {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isStepFunctionTarget(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  if (ts.isIdentifier(unwrapped)) {
    return unwrapped.text === 'step';
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    return unwrapped.name.text === 'step';
  }
  if (ts.isElementAccessExpression(unwrapped) && ts.isStringLiteralLike(unwrapped.argumentExpression)) {
    return unwrapped.argumentExpression.text === 'step';
  }
  return false;
}

function isGlobalThisExpression(expr: ts.Expression): boolean {
  return ts.isIdentifier(expr) && expr.text === 'globalThis';
}

function isNonGlobalIdentifierPosition(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;

  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isPropertySignature(parent) && parent.name === node) return true;
  if (ts.isPropertyDeclaration(parent) && parent.name === node) return true;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return true;
  if (ts.isMethodSignature(parent) && parent.name === node) return true;
  if (ts.isGetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isSetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isEnumMember(parent) && parent.name === node) return true;
  if (ts.isParameter(parent) && parent.name === node) return true;
  if (ts.isVariableDeclaration(parent) && parent.name === node) return true;
  if (ts.isFunctionDeclaration(parent) && parent.name === node) return true;
  if (ts.isFunctionExpression(parent) && parent.name === node) return true;
  if (ts.isClassDeclaration(parent) && parent.name === node) return true;
  if (ts.isClassExpression(parent) && parent.name === node) return true;
  if (ts.isInterfaceDeclaration(parent) && parent.name === node) return true;
  if (ts.isTypeAliasDeclaration(parent) && parent.name === node) return true;
  if (ts.isTypeParameterDeclaration(parent) && parent.name === node) return true;
  if (ts.isEnumDeclaration(parent) && parent.name === node) return true;
  if (ts.isModuleDeclaration(parent) && parent.name === node) return true;
  if (ts.isLabeledStatement(parent) && parent.label === node) return true;
  if (ts.isBreakOrContinueStatement(parent) && parent.label === node) return true;
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (ts.isImportSpecifier(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (ts.isExportSpecifier(parent) && (parent.name === node || parent.propertyName === node)) return true;
  if (ts.isImportClause(parent) && parent.name === node) return true;
  if (ts.isNamespaceImport(parent) && parent.name === node) return true;
  if (ts.isNamespaceExport(parent) && parent.name === node) return true;
  if (ts.isImportEqualsDeclaration(parent) && parent.name === node) return true;
  if (ts.isQualifiedName(parent) && parent.right === node) return true;
  if (ts.isJsxAttribute(parent) && parent.name === node) return true;

  return false;
}

function collectBindingNames(name: ts.BindingName, target: Set<string>): void {
  if (ts.isIdentifier(name)) {
    target.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) {
      collectBindingNames(element.name, target);
    }
  }
}

function collectLocalValueBindings(container: ts.Node): Set<string> {
  const bindings = new Set<string>();

  if (ts.isFunctionLike(container)) {
    for (const param of container.parameters) {
      collectBindingNames(param.name, bindings);
    }
    if (ts.isFunctionExpression(container) && container.name) {
      bindings.add(container.name.text);
    }
  }

  const scanStatements = (statements: ts.NodeArray<ts.Statement>) => {
    for (const stmt of statements) {
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          collectBindingNames(decl.name, bindings);
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        bindings.add(stmt.name.text);
      } else if (ts.isClassDeclaration(stmt) && stmt.name) {
        bindings.add(stmt.name.text);
      } else if (ts.isImportDeclaration(stmt) && stmt.importClause) {
        if (stmt.importClause.name) bindings.add(stmt.importClause.name.text);
        const named = stmt.importClause.namedBindings;
        if (named && ts.isNamespaceImport(named)) bindings.add(named.name.text);
        if (named && ts.isNamedImports(named)) {
          for (const spec of named.elements) bindings.add(spec.name.text);
        }
      }
    }
  };

  if (ts.isSourceFile(container) || ts.isBlock(container)) {
    scanStatements(container.statements);
  }
  if (ts.isCatchClause(container) && container.variableDeclaration) {
    collectBindingNames(container.variableDeclaration.name, bindings);
  }

  return bindings;
}

function isInsideTypeNode(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isTypeNode(current) || ts.isInterfaceDeclaration(current) || ts.isTypeAliasDeclaration(current)) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function findForbiddenDomGlobals(sourceFile: ts.SourceFile): string[] {
  const hits: string[] = [];

  const visit = (node: ts.Node, scopeBindings: Set<string>) => {
    let nextScope = scopeBindings;
    if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isFunctionLike(node) || ts.isCatchClause(node)) {
      const local = collectLocalValueBindings(node);
      if (local.size > 0) {
        nextScope = new Set(scopeBindings);
        for (const name of local) nextScope.add(name);
      }
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      isGlobalThisExpression(node.expression) &&
      FORBIDDEN_DOM_GLOBALS.has(node.name.text)
    ) {
      hits.push(`globalThis.${node.name.text}`);
    } else if (
      ts.isElementAccessExpression(node) &&
      isGlobalThisExpression(node.expression) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      FORBIDDEN_DOM_GLOBALS.has(node.argumentExpression.text)
    ) {
      hits.push(`globalThis.${node.argumentExpression.text}`);
    } else if (
      ts.isIdentifier(node) &&
      FORBIDDEN_DOM_GLOBALS.has(node.text) &&
      !isNonGlobalIdentifierPosition(node)
    ) {
      if (isInsideTypeNode(node) || !nextScope.has(node.text)) {
        hits.push(node.text);
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextScope));
  };

  visit(sourceFile, new Set());
  return [...new Set(hits)];
}

function getWallClockCallLabel(node: ts.CallExpression): string | null {
  const expr = unwrapExpression(node.expression);
  if (ts.isPropertyAccessExpression(expr)) {
    const member = expr.name.text;
    if (member !== 'now') return null;
    const target = unwrapExpression(expr.expression);
    if (ts.isIdentifier(target) && (target.text === 'Date' || target.text === 'performance')) {
      return `${target.text}.now(`;
    }
    if (
      ts.isPropertyAccessExpression(target) &&
      isGlobalThisExpression(target.expression) &&
      (target.name.text === 'Date' || target.name.text === 'performance')
    ) {
      return `globalThis.${target.name.text}.now(`;
    }
  } else if (
    ts.isElementAccessExpression(expr) &&
    ts.isStringLiteralLike(expr.argumentExpression) &&
    expr.argumentExpression.text === 'now'
  ) {
    const target = unwrapExpression(expr.expression);
    if (ts.isIdentifier(target) && (target.text === 'Date' || target.text === 'performance')) {
      return `${target.text}['now'](`;
    }
  }
  return null;
}

function extractStepFunctionBodies(sourceFile: ts.SourceFile): ts.ConciseBody[] {
  const bodies: ts.ConciseBody[] = [];

  const pushIfFunction = (expr: ts.Expression | undefined) => {
    if (!expr) return;
    const unwrapped = unwrapExpression(expr);
    if (ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped)) {
      bodies.push(unwrapped.body);
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'step' && node.body) {
      bodies.push(node.body);
    } else if (ts.isMethodDeclaration(node) && getPropertyNameText(node.name) === 'step' && node.body) {
      bodies.push(node.body);
    } else if (ts.isPropertyDeclaration(node) && getPropertyNameText(node.name) === 'step') {
      pushIfFunction(node.initializer);
    } else if (ts.isPropertyAssignment(node) && getPropertyNameText(node.name) === 'step') {
      pushIfFunction(node.initializer);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'step'
    ) {
      pushIfFunction(node.initializer);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isStepFunctionTarget(node.left)
    ) {
      pushIfFunction(node.right);
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return bodies;
}

function findWallClockReadsInStepBodies(sourceFile: ts.SourceFile): string[] {
  const reportedCallPositions = new Set<number>();
  const hits: string[] = [];

  for (const body of extractStepFunctionBodies(sourceFile)) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const label = getWallClockCallLabel(node);
        if (label && !reportedCallPositions.has(node.getStart(sourceFile))) {
          reportedCallPositions.add(node.getStart(sourceFile));
          hits.push(label);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
  }

  return hits;
}

describe('TinyVerse architecture boundary guard', () => {
  it('forbids DOM, React, and Three.js imports inside packages/schema', () => {
    const violations: string[] = [];
    const forbiddenDepPattern =
      /^(?:react|react-dom|@types\/react|@types\/react-dom|three|@types\/three|@tinyverse\/engine|@tinyverse\/elements|@tinyverse\/kit-)/;
    for (const dep of readPackageDeps('packages/schema/package.json')) {
      if (forbiddenDepPattern.test(dep)) {
        violations.push(`packages/schema/package.json: forbidden dependency "${dep}"`);
      }
    }

    const forbiddenImportPattern =
      /^(?:react|react-dom|three|@tinyverse\/engine|@tinyverse\/elements|@tinyverse\/kit-)(?:\/|$)/;

    for (const file of listSourceFiles('packages/schema/src')) {
      const sourceFile = parseSourceFile(file);
      const rel = toPosix(file);
      for (const spec of extractImportSpecifiers(sourceFile)) {
        if (forbiddenImportPattern.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
        }
      }
      for (const domGlobal of findForbiddenDomGlobals(sourceFile)) {
        violations.push(`${rel}: forbidden DOM global "${domGlobal}"`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('forbids React, kits/*, and apps/* imports inside packages/engine', () => {
    const violations: string[] = [];
    const forbiddenDepPattern =
      /^(?:react|react-dom|@types\/react|@types\/react-dom|@tinyverse\/kit-|@tinyverse\/studio)/;
    for (const dep of readPackageDeps('packages/engine/package.json')) {
      if (forbiddenDepPattern.test(dep)) {
        violations.push(`packages/engine/package.json: forbidden dependency "${dep}"`);
      }
    }

    const forbiddenImportPattern =
      /^(?:react|react-dom|@tinyverse\/kit-|@tinyverse\/studio)(?:\/|$)|(?:^|\/)(?:kits|apps)\//;
    for (const file of listSourceFiles('packages/engine/src')) {
      const sourceFile = parseSourceFile(file);
      const rel = toPosix(file);
      for (const spec of extractImportSpecifiers(sourceFile)) {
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
      const sourceFile = parseSourceFile(file);
      const insideMaterials = rel.startsWith('packages/engine/src/materials/');
      const insideEngineSrc = rel.startsWith('packages/engine/src/');

      for (const spec of extractImportSpecifiers(sourceFile)) {
        if (spec === 'three/tsl' || spec.startsWith('three/tsl/')) {
          if (!insideMaterials) {
            violations.push(
              `${rel}: "three/tsl" must only be imported inside packages/engine/src/materials/`,
            );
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

    for (const file of listSourceFiles('packages/engine/src')) {
      const rel = toPosix(file);
      const sourceFile = parseSourceFile(file);
      for (const callLabel of findWallClockReadsInStepBodies(sourceFile)) {
        violations.push(`${rel}: forbidden wall-clock read "${callLabel}" inside step(...)`);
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
