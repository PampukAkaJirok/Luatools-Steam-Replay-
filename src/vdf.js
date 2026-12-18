'use strict';

function parse(text) {
  let i = 0;
  const n = text.length;

  function skipWs() {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) { i++; continue; }
      if (c === 47 && text.charCodeAt(i + 1) === 47) {
        while (i < n && text.charCodeAt(i) !== 10) i++;
        continue;
      }
      break;
    }
  }

  function readToken() {
    skipWs();
    if (i >= n) return null;
    const c = text[i];

    if (c === '{') { i++; return '{'; }
    if (c === '}') { i++; return '}'; }

    if (c === '"') {
      i++;
      let out = '';
      while (i < n) {
        const ch = text[i];
        if (ch === '\\' && i + 1 < n) { out += text[i + 1]; i += 2; continue; }
        if (ch === '"') { i++; break; }
        out += ch;
        i++;
      }
      return out;
    }

    let out = '';
    while (i < n && !' \t\r\n{}"'.includes(text[i])) { out += text[i]; i++; }
    return out;
  }

  function readValue() {
    const t = readToken();
    if (t === null || t === '}') return undefined;
    if (t !== '{') return t;

    const obj = {};
    for (;;) {
      skipWs();
      if (i >= n) break;
      if (text[i] === '}') { i++; break; }

      const key = readToken();
      if (key === null || key === '}') break;

      const val = readValue();
      if (val === undefined) break;

      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        if (!Array.isArray(obj[key])) obj[key] = [obj[key]];
        obj[key].push(val);
      } else {
        obj[key] = val;
      }
    }
    return obj;
  }

  const root = {};
  for (;;) {
    skipWs();
    if (i >= n) break;
    if (text[i] === '}') { i++; continue; }

    const key = readToken();
    if (key === null) break;

    const val = readValue();
    if (val === undefined) continue;

    if (Object.prototype.hasOwnProperty.call(root, key)) {
      if (!Array.isArray(root[key])) root[key] = [root[key]];
      root[key].push(val);
    } else {
      root[key] = val;
    }
  }
  return root;
}

function parseFile(path) {
  const fs = require('fs');
  try {
    return parse(fs.readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

module.exports = { parse, parseFile };
