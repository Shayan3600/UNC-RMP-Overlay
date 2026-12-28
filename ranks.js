// One course at a time. All inputs come from the current results and local ratings.
const RMPRanks = (() => {
  // UNC's status icon can run directly into the enrollment count in textContent.
  // A count by itself says nothing about restrictions or waitlists.
  function isOpen(text) {
    return typeof text === "string" &&
      /^(?:open|o)(?:\s*\d+\s*(?:\/|of)\s*\d+)?$/i.test(text.trim());
  }

  function delta(overall, course) {
    if (!Number.isFinite(overall) || !Number.isFinite(course)) return null;
    const gap = course - overall;
    // Compare before rounding. Allow for subtraction error at the half-point boundary.
    const tolerance = Number.EPSILON * Math.max(1, overall, course);
    if (Math.abs(gap) + tolerance < 0.5) return null;
    return Math.sign(gap) * Math.round((Math.abs(gap) + tolerance) * 10) / 10;
  }

  // Tie on the exact score displayed by the overlay, even if raw averages differ.
  function score(person) {
    return Number(person.info.avgRating.toFixed(1));
  }

  function rank(entries) {
    const people = new Map();
    for (const { key, name, info, section, open } of entries) {
      if (!Number.isFinite(info?.avgRating) || info.avgRating <= 0 ||
          !Number.isFinite(info.count) || info.count < 5) continue;
      if (!people.has(key)) people.set(key, { key, name, info, sections: [] });
      const { sections } = people.get(key);
      const existing = sections.find(item => item.label === section);
      if (existing) existing.open ||= open;
      else sections.push({ label: section, open });
    }

    const sorted = [...people.values()].sort((a, b) =>
      score(b) - score(a) || a.name.localeCompare(b.name));
    let bestOpenRank;
    sorted.forEach((person, i) => {
      const previous = sorted[i - 1];
      person.rank = previous && score(previous) === score(person) ? previous.rank : i + 1;
      const available = person.sections.some(section => section.open);
      if (available) bestOpenRank ??= person.rank;
      person.bestOpen = available && person.rank === bestOpenRank;
    });
    return sorted;
  }

  return { rank, delta, isOpen };
})();

if (typeof module !== "undefined") module.exports = RMPRanks;
