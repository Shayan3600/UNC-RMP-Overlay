// Parses instructor names from the page and matches them to ratings.json.
// No DOM access here, so it can be unit tested with Node.

const RMPNames = (() => {
  const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md"]);
  const PLACEHOLDER = /\b(staff|tba|tbd|announced|instructor)\b/i;
  const NAME_WORD = /^\p{L}[\p{L}\p{M}'’.-]*$/u;

  // "José García-López, Jr." -> "jose garcia lopez"
  function norm(s) {
    const words = (s || "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/['’.]/g, "")
      .replace(/[^\p{L}]+/gu, " ")
      .trim()
      .split(" ");
    while (words.length > 2 && SUFFIXES.has(words[words.length - 1])) words.pop();
    return words.join(" ");
  }

  function isName(s) {
    const words = (s || "").trim().split(/\s+/);
    return words.length >= 2 && words.length <= 6 &&
      words.every(w => NAME_WORD.test(w)) && !PLACEHOLDER.test(s);
  }

  // Splits "Ann Lee, Bob Ray" into two names and flips "Lee, Ann" into one.
  function parse(text) {
    const names = [];
    for (const chunk of (text || "").split(/[;\n&]/)) {
      const parts = chunk.split(",")
        .map(p => p.trim().replace(/\s+/g, " "))
        .filter(p => p && !SUFFIXES.has(p.toLowerCase().replace(/\./g, "")));
      const lastFirst = parts.length === 2 && parts.some(p => !p.includes(" "));
      names.push(...(lastFirst ? [`${parts[1]} ${parts[0]}`] : parts));
    }
    return [...new Set(names)].filter(isName);
  }

  function firstLast(words) {
    return `${words[0]} ${words[words.length - 1]}`;
  }

  // Missing middle names are fine; conflicting ones are not. "j" fits "james".
  // Hyphenated surnames are split by norm(), so their first half counts here too.
  function middlesAgree(a, b) {
    const [short, long] = [a.slice(1, -1), b.slice(1, -1)].sort((x, y) => x.length - y.length);
    let i = 0;
    for (const word of long) {
      if (i < short.length && (word.startsWith(short[i]) || short[i].startsWith(word))) i++;
    }
    return i === short.length;
  }

  function buildIndex(ratings) {
    const exact = new Map();
    const byFirstLast = new Map();
    for (const [name, info] of Object.entries(ratings)) {
      const key = norm(name);
      if (!key.includes(" ")) continue;
      exact.set(key, info); // same name twice: the later one wins
    }
    for (const [key, info] of exact) {
      const words = key.split(" ");
      const short = firstLast(words);
      if (!byFirstLast.has(short)) byFirstLast.set(short, []);
      byFirstLast.get(short).push({ words, info });
    }
    return { exact, byFirstLast };
  }

  // Returns null when two professors fit equally well: no rating beats a wrong one.
  function find(index, name) {
    const key = norm(name);
    if (index.exact.has(key)) return index.exact.get(key);
    const words = key.split(" ");
    const hits = (index.byFirstLast.get(firstLast(words)) || [])
      .filter(c => middlesAgree(words, c.words));
    return hits.length === 1 ? hits[0].info : null;
  }

  return { norm, isName, parse, buildIndex, find };
})();

if (typeof module !== "undefined") module.exports = RMPNames;
