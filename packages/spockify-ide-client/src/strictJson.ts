/** Strict bounded JSON: rejects duplicate members, non-finite numbers and deep nesting. */
export function parseStrictJson(text: string): any {
  let at = 0;
  const white = () => { while (/[ \t\n\r]/.test(text[at] ?? '') && at < text.length) at++; };
  const fail = (): never => { throw new Error('invalid or ambiguous JSON'); };
  const string = (): string => {
    const begin = at++;
    while (at < text.length) {
      if (text[at] === '\\') { at += 2; continue; }
      if (text[at++] === '"') return JSON.parse(text.slice(begin, at));
    }
    return fail();
  };
  const value = (depth: number): any => {
    if (depth > 64) return fail(); white();
    const c = text[at];
    if (c === '"') return string();
    if (c === '{') {
      at++; white(); const obj: Record<string, unknown> = Object.create(null);
      if (text[at] === '}') { at++; return obj; }
      while (at < text.length) {
        white(); if (text[at] !== '"') return fail(); const key = string(); white();
        if (Object.hasOwn(obj, key) || text[at++] !== ':') return fail();
        obj[key] = value(depth + 1); white(); const next = text[at++];
        if (next === '}') return obj; if (next !== ',') return fail();
      }
      return fail();
    }
    if (c === '[') {
      at++; white(); const arr: unknown[] = [];
      if (text[at] === ']') { at++; return arr; }
      while (at < text.length) {
        arr.push(value(depth + 1)); white(); const next = text[at++];
        if (next === ']') return arr; if (next !== ',') return fail();
      }
      return fail();
    }
    for (const [word, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, at)) { at += word.length; return result; }
    }
    const token = text.slice(at).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (!token) return fail(); at += token[0].length; const number = Number(token[0]);
    return Number.isFinite(number) ? number : fail();
  };
  const result = value(0); white(); if (at !== text.length) return fail(); return result;
}
