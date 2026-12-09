// The static dependency graph of the frontend: which modules a module imports (`import … from`,
// `import "…"`, `export … from`) and which stylesheets a stylesheet pulls in with @import. The page shell
// uses it to list every file the entry module and the entry stylesheet need up front (modulepreload /
// preload), so a cold load requests them all in one round instead of discovering them one import level
// at a time (backend/offline-manifest.js).
//
// Worked out from the source text on every manifest rebuild, like the precache list: nothing to keep up
// to date by hand. Only static imports count. `import()` and `new URL("./x.js", import.meta.url)` (the
// analysis Worker) are loaded later or elsewhere on purpose and are left out.
//
// This is not a full JavaScript parser, only a tokenizer that knows enough to never mistake the inside of
// a string, template literal, comment or regular expression for code: that is all it takes to find
// import and export declarations, which can only appear at the top level of a module.

const path = require("node:path");

// After one of these words a `/` starts a regular expression, not a division.
const KEYWORDS_BEFORE_EXPRESSION = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

function isNameChar(code) {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 36 || // $
    code === 95 || // _
    code === 35 || // # (private names)
    code === 92 || // \ (unicode escapes in names)
    code >= 128
  );
}

function isSpace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12 || code === 0xfeff || code === 0xa0 || code === 0x2028 || code === 0x2029;
}

/**
 * Splits module source into tokens: { type: "name" | "string" | "punct" | "template" | "regex", value,
 * depth }, where depth counts the brackets ((, [, {, ${) open before the token. Comments and whitespace
 * are dropped. A string token's value is the string's contents (escapes are kept as written).
 */
function tokenizeJs(source) {
  const text = String(source);
  const tokens = [];
  // Open brackets; "${" marks a template literal substitution, whose "}" resumes the template.
  const stack = [];
  let index = text.startsWith("#!") ? text.indexOf("\n") === -1 ? text.length : text.indexOf("\n") : 0;

  const push = (type, value) => {
    tokens.push({ type, value, depth: stack.length });
  };

  const regexAllowed = () => {
    const previous = tokens[tokens.length - 1];
    if (!previous) {
      return true;
    }
    if (previous.type === "name") {
      return KEYWORDS_BEFORE_EXPRESSION.has(previous.value);
    }
    if (previous.type === "punct") {
      return !(previous.value === ")" || previous.value === "]" || previous.value === "}");
    }
    return false; // after a string, template, regex: division
  };

  // Reads a template literal's text from index (just after ` or }) up to its end or its next ${.
  const readTemplate = () => {
    while (index < text.length) {
      const char = text[index];
      if (char === "\\") {
        index += 2;
      } else if (char === "`") {
        index += 1;
        push("template", "");
        return;
      } else if (char === "$" && text[index + 1] === "{") {
        index += 2;
        push("template", "");
        stack.push("${");
        return;
      } else {
        index += 1;
      }
    }
  };

  while (index < text.length) {
    const code = text.charCodeAt(index);
    const char = text[index];

    if (isSpace(code)) {
      index += 1;
      continue;
    }

    if (char === "/" && text[index + 1] === "/") {
      const end = text.indexOf("\n", index);
      index = end === -1 ? text.length : end;
      continue;
    }

    if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }

    if (char === '"' || char === "'") {
      let end = index + 1;
      while (end < text.length && text[end] !== char && text[end] !== "\n") {
        end += text[end] === "\\" ? 2 : 1;
      }
      push("string", text.slice(index + 1, end));
      index = end + 1;
      continue;
    }

    if (char === "`") {
      index += 1;
      readTemplate();
      continue;
    }

    if (char === "/" && regexAllowed()) {
      let end = index + 1;
      let inClass = false;
      while (end < text.length && text[end] !== "\n") {
        const current = text[end];
        if (current === "\\") {
          end += 2;
          continue;
        }
        if (current === "[") {
          inClass = true;
        } else if (current === "]") {
          inClass = false;
        } else if (current === "/" && !inClass) {
          break;
        }
        end += 1;
      }
      end += 1;
      while (end < text.length && isNameChar(text.charCodeAt(end))) {
        end += 1; // flags
      }
      push("regex", text.slice(index, end));
      index = end;
      continue;
    }

    if (isNameChar(code)) {
      let end = index + 1;
      while (end < text.length && isNameChar(text.charCodeAt(end))) {
        end += 1;
      }
      push("name", text.slice(index, end));
      index = end;
      continue;
    }

    if (char === "(" || char === "[" || char === "{") {
      push("punct", char);
      stack.push(char);
      index += 1;
      continue;
    }

    if (char === ")" || char === "]" || char === "}") {
      const open = stack.pop();
      if (open === "${") {
        index += 1;
        readTemplate();
        continue;
      }
      push("punct", char);
      index += 1;
      continue;
    }

    push("punct", char);
    index += 1;
  }

  return tokens;
}

/**
 * The module specifiers a module imports statically, in source order: `import x from "s"`,
 * `import "s"`, `import { a } from "s"`, `export * from "s"`, `export { a } from "s"`. Dynamic import()
 * and import.meta are not static imports and are skipped.
 */
function parseJsImports(source) {
  const tokens = tokenizeJs(source);
  const specifiers = [];
  const isPunct = (token, value) => token && token.type === "punct" && token.value === value;
  const isName = (token, value) => token && token.type === "name" && token.value === value;

  // From tokens[start], the specifier of a `… from "s"` clause, before the statement ends.
  const findFrom = (start) => {
    for (let k = start; k < tokens.length; k += 1) {
      const token = tokens[k];
      if (isPunct(token, ";") || (token.depth === 0 && (isName(token, "import") || isName(token, "export")) && k > start)) {
        return null;
      }
      if (token.depth === 0 && isName(token, "from") && tokens[k + 1] && tokens[k + 1].type === "string") {
        return tokens[k + 1].value;
      }
    }
    return null;
  };

  tokens.forEach((token, k) => {
    if (token.depth !== 0 || token.type !== "name") {
      return;
    }
    const previous = tokens[k - 1];
    if (isPunct(previous, ".")) {
      return; // obj.import, obj.export
    }
    const next = tokens[k + 1];
    if (!next) {
      return;
    }

    if (token.value === "import") {
      if (isPunct(next, "(") || isPunct(next, ".")) {
        return; // import("…"), import.meta
      }
      const specifier = next.type === "string" ? next.value : findFrom(k + 1);
      if (specifier !== null) {
        specifiers.push(specifier);
      }
      return;
    }

    if (token.value === "export" && (isPunct(next, "*") || isPunct(next, "{"))) {
      const specifier = findFrom(k + 1);
      if (specifier !== null) {
        specifiers.push(specifier);
      }
    }
  });

  return specifiers;
}

/**
 * The URLs a stylesheet @imports, in order. @import only counts before any other rule (after @charset
 * and statement @layer), as in the browser, so a later @import (ignored by browsers) and the text
 * "@import" inside a comment or a string are not picked up.
 */
function parseCssImports(source) {
  const text = String(source);
  const urls = [];
  let index = 0;

  const skipSpaceAndComments = () => {
    for (;;) {
      while (index < text.length && isSpace(text.charCodeAt(index))) {
        index += 1;
      }
      if (text.startsWith("/*", index)) {
        const end = text.indexOf("*/", index + 2);
        index = end === -1 ? text.length : end + 2;
        continue;
      }
      return;
    }
  };

  const readString = () => {
    const quote = text[index];
    let end = index + 1;
    let value = "";
    while (end < text.length && text[end] !== quote) {
      if (text[end] === "\\") {
        value += text[end + 1] || "";
        end += 2;
      } else {
        value += text[end];
        end += 1;
      }
    }
    index = end + 1;
    return value;
  };

  // Moves past the end of the current statement (its ";"), skipping strings and parentheses. Returns
  // false when a "{" comes first: a block, after which @import is no longer allowed.
  const skipStatement = () => {
    let parens = 0;
    while (index < text.length) {
      const char = text[index];
      if (char === '"' || char === "'") {
        readString();
        continue;
      }
      if (text.startsWith("/*", index)) {
        const end = text.indexOf("*/", index + 2);
        index = end === -1 ? text.length : end + 2;
        continue;
      }
      index += 1;
      if (char === "(") {
        parens += 1;
      } else if (char === ")") {
        parens = Math.max(0, parens - 1);
      } else if (char === ";" && parens === 0) {
        return true;
      } else if (char === "{" && parens === 0) {
        return false;
      }
    }
    return false;
  };

  if (text.charCodeAt(0) === 0xfeff) {
    index = 1;
  }

  for (;;) {
    skipSpaceAndComments();
    const atRule = /^@([a-zA-Z-]+)/.exec(text.slice(index, index + 32));
    if (!atRule) {
      return urls;
    }
    const name = atRule[1].toLowerCase();
    if (name !== "import" && name !== "charset" && name !== "layer") {
      return urls;
    }
    index += atRule[0].length;

    if (name === "import") {
      skipSpaceAndComments();
      let url = null;
      if (text[index] === '"' || text[index] === "'") {
        url = readString();
      } else if (/^url\(/i.test(text.slice(index, index + 4))) {
        index += 4;
        skipSpaceAndComments();
        if (text[index] === '"' || text[index] === "'") {
          url = readString();
        } else {
          const end = text.indexOf(")", index);
          url = text.slice(index, end === -1 ? text.length : end).trim();
          index = end === -1 ? text.length : end;
        }
      }
      if (url !== null) {
        urls.push(url);
      }
    }

    if (!skipStatement()) {
      return urls;
    }
  }
}

/**
 * The frontend-relative path a relative specifier ("./x.js", "../styles/a.css") names, seen from the
 * file at fromPath; null for anything else: bare names, root-absolute paths ("/scripts/x.js", which
 * would leave the version prefix), full URLs, query strings or fragments, and paths that leave frontend/.
 */
function resolveRelative(fromPath, specifier) {
  if (!/^\.\.?\//.test(specifier) || /[?#%\\]/.test(specifier)) {
    return null;
  }
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), specifier));
  if (resolved.startsWith("../") || resolved === ".." || resolved.startsWith("/")) {
    return null;
  }
  return resolved;
}

function reportParseError(relativePath, error) {
  console.warn(`Preload graph: could not read the imports of ${relativePath}, not preloading them:`, error);
}

/**
 * The direct static dependencies of each .js and .css file: Map<relativePath, relativePath[]>, keeping
 * only dependencies that are themselves among the files (sources maps a frontend-relative path to its
 * text). Order follows the source; duplicates are dropped.
 *
 * Preloading is only an optimisation, so a file the parser cannot handle must not break anything: it gets
 * no dependency edges (the browser then discovers its imports itself) and onError hears about it once
 * per graph build. Every other file is unaffected.
 */
function buildDependencyGraph(sources, onError = reportParseError) {
  const graph = new Map();
  sources.forEach((source, relativePath) => {
    const extension = path.posix.extname(relativePath).toLowerCase();
    if (extension !== ".js" && extension !== ".css") {
      return;
    }
    let specifiers;
    try {
      specifiers = extension === ".js" ? parseJsImports(source) : parseCssImports(source);
    } catch (error) {
      onError(relativePath, error);
      graph.set(relativePath, []);
      return;
    }
    const dependencies = [];
    specifiers.forEach((specifier) => {
      const resolved = resolveRelative(relativePath, specifier);
      if (resolved && sources.has(resolved) && !dependencies.includes(resolved)) {
        dependencies.push(resolved);
      }
    });
    graph.set(relativePath, dependencies);
  });
  return graph;
}

/**
 * Every file reachable from the entries through the graph, entries first, each listed once (cycles are
 * fine). Breadth-first, so files the page needs first are listed first.
 */
function collectReachable(graph, entries) {
  const seen = new Set();
  const queue = [];
  entries.forEach((entry) => {
    if (!seen.has(entry)) {
      seen.add(entry);
      queue.push(entry);
    }
  });
  for (let k = 0; k < queue.length; k += 1) {
    (graph.get(queue[k]) || []).forEach((dependency) => {
      if (!seen.has(dependency)) {
        seen.add(dependency);
        queue.push(dependency);
      }
    });
  }
  return queue;
}

module.exports = {
  buildDependencyGraph,
  collectReachable,
  parseCssImports,
  parseJsImports,
  resolveRelative,
  tokenizeJs,
};
