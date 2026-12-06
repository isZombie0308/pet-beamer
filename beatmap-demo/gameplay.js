const stemLanes = [
  { id: "drums", label: "鼓", key: "D", types: ["heavy", "light"], gaps: { easy: 0.82, medium: 0.43, expert: 0.12 } },
  { id: "bass", label: "贝斯", key: "F", types: ["bass"], gaps: { easy: 1.0, medium: 0.52, expert: 0.12 } },
  { id: "vocals", label: "人声", key: "J", types: ["vocal"], gaps: { easy: 1.0, medium: 0.55, expert: 0.12 } },
  { id: "other", label: "其他", key: "K", types: ["melody"], gaps: { easy: 0.95, medium: 0.5, expert: 0.12 } },
];

const hitWindow = 0.18;

function selectChartNotes(chartNotes, settings, duration) {
  const ordered = [...chartNotes].sort((a, b) => a.time - b.time);
  const selected = [];
  for (const [lane, stem] of stemLanes.entries()) {
    const difficulty = settings[stem.id];
    if (!difficulty) continue;
    const gap = stem.gaps[difficulty];
    if (!Number.isFinite(gap)) throw new Error(`未知难度：${difficulty}`);
    const picked = [];
    for (const raw of ordered) {
      if (!stem.types.includes(raw.type) || raw.time >= duration) continue;
      const note = { ...raw, lane, stem: stem.id, judged: false,
        duration: Number.isFinite(raw.duration) ? Math.max(0, raw.duration) : 0 };
      const previous = picked.at(-1);
      if (previous && note.time < previous.time + previous.duration + 0.06) continue;
      if (previous && note.time - previous.time < gap) {
        const before = picked.at(-2);
        const priority = (note.duration > 0 && previous.duration === 0) ||
          (note.type === "heavy" && previous.type === "light");
        if (priority && (!before || note.time - before.time - before.duration >= gap)) {
          picked[picked.length - 1] = note;
        }
        continue;
      }
      picked.push(note);
    }
    selected.push(...picked);
  }
  return selected.sort((a, b) => a.time - b.time || a.lane - b.lane);
}

function findPlayableNote(notes, lane, time, first = 0) {
  let best = null;
  for (let i = first; i < notes.length; i++) {
    const note = notes[i];
    if (note.time > time + hitWindow) break;
    const distance = Math.abs(note.time - time);
    if (note.lane === lane && !note.judged && distance <= hitWindow &&
        (!best || distance < Math.abs(best.time - time))) best = note;
  }
  return best;
}

function hitGrade(delta) {
  const distance = Math.abs(delta);
  if (distance <= 0.055) return { label: "完美", points: 100, kind: "perfect" };
  if (distance <= 0.12) return { label: "准确", points: 70, kind: "good" };
  return { label: delta < 0 ? "稍早" : "稍晚", points: 40, kind: "good" };
}
