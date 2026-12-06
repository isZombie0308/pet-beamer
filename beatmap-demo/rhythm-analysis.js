/* Analyse a bounded window of decoded audio, then commit only the middle
   beats. Later windows can refine the future without moving published notes. */
function createLiveRhythmReader(buffer, includeLane = false) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  let frontier = 0;
  let lastTime = -Infinity;
  return function readAhead(playTime) {
    const notes = [];
    // After an inactive tab resumes, skip expired audio rather than blocking
    // playback with a backlog of events that can no longer be played.
    frontier = Math.max(frontier, playTime);
    if (frontier > playTime + 1 || frontier >= buffer.duration) return notes;
    const end = Math.min(buffer.duration, frontier + 2);
    const first = Math.max(0, Math.floor((frontier - 3) * buffer.sampleRate));
    const last = Math.min(buffer.length, Math.ceil((end + 3) * buffer.sampleRate));
    const window = {
      numberOfChannels: channels.length, sampleRate: buffer.sampleRate,
      length: last - first, getChannelData: i => channels[i].subarray(first, last),
    };
    const chart = analyzeRhythmAudio(window);
    for (const note of chart?.notes || []) {
      const time = note.time + first / buffer.sampleRate;
      if (time < frontier || time >= end || time - lastTime < 0.28) continue;
      const event = { ...note, time };
      if (includeLane) event.lane = liveFrequencyLane(channels, buffer.sampleRate, time);
      notes.push(event);
      lastTime = time;
    }
    frontier = end;
    return notes;
  };
}

// Three successive low-pass cutoffs split the attack into four coarse bands.
function liveFrequencyLane(channels, rate, time) {
  const start = Math.max(0, Math.floor((time - 0.02) * rate));
  const end = Math.min(channels[0].length, Math.ceil((time + 0.09) * rate));
  const gains = [160, 650, 2500].map(hz => 1 - Math.exp(-2 * Math.PI * hz / rate));
  const energy = [0, 0, 0, 0];
  for (const channel of channels) {
    const low = [0, 0, 0];
    for (let i = start; i < end; i++) {
      const value = channel[i];
      let previous = 0;
      for (let b = 0; b < low.length; b++) {
        low[b] += gains[b] * (value - low[b]);
        energy[b] += (low[b] - previous) ** 2;
        previous = low[b];
      }
      energy[3] += (value - previous) ** 2;
    }
  }
  return energy.indexOf(Math.max(...energy));
}

/* Extract onset candidates, then fit a continuous sequence of main beats. */
function analyzeRhythmAudio(buffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const step = Math.max(1, Math.floor(buffer.sampleRate / 12000));
  const frameSize = Math.round(buffer.sampleRate * 0.005 / step);
  const hop = frameSize * step / buffer.sampleRate;
  const smoothing = 1 - Math.exp(-2 * Math.PI * 160 * step / buffer.sampleRate);
  const low = new Float32Array(channels.length);
  const peaks = [];
  const frameLevels = [];
  let previousBass = 0;
  let previousHigh = 0;
  let bassFloor = 0;
  let highFloor = 0;
  let previousFrame = null;
  let earlierStrength = 0;

  for (let start = 0; start < buffer.length; start += frameSize * step) {
    let bassPower = 0;
    let highPower = 0;
    const end = Math.min(buffer.length, start + frameSize * step);
    for (let sample = start; sample < end; sample += step) {
      for (let channel = 0; channel < channels.length; channel++) {
        const value = channels[channel][sample];
        low[channel] += smoothing * (value - low[channel]);
        bassPower += low[channel] ** 2;
        highPower += (value - low[channel]) ** 2;
      }
    }
    const bass = Math.sqrt(bassPower / (frameSize * channels.length));
    const high = Math.sqrt(highPower / (frameSize * channels.length));
    const bassRise = Math.max(0, bass - Math.max(previousBass * 1.04, bassFloor * 1.25));
    const highRise = Math.max(0, high - Math.max(previousHigh * 1.04, highFloor * 1.25));
    const strength = Math.hypot(bassRise, highRise);
    frameLevels.push(Math.hypot(bass, high));
    if (previousFrame && previousFrame.strength > earlierStrength && previousFrame.strength >= strength) {
      peaks.push(previousFrame);
    }
    earlierStrength = previousFrame?.strength || 0;
    previousFrame = { frame: frameLevels.length - 1, time: start / buffer.sampleRate, strength };
    previousBass = bass;
    previousHigh = high;
    bassFloor += (bass - bassFloor) * 0.08;
    highFloor += (high - highFloor) * 0.08;
  }

  const strengths = peaks.map((peak) => peak.strength).sort((a, b) => a - b);
  const threshold = Math.max(0.0015, (strengths[Math.floor(strengths.length * 0.95)] || 0) * 0.09,
    (strengths.at(-1) || 0) * 0.025);
  const attacks = [];
  for (const peak of peaks) {
    if (peak.strength < threshold) continue;
    const last = attacks.at(-1);
    if (last && peak.time - last.time < 0.075) {
      if (peak.strength > last.strength) attacks[attacks.length - 1] = peak;
    } else {
      attacks.push(peak);
    }
  }
  const sections = [];
  let section = [];
  for (const attack of attacks) {
    if (section.length && attack.time - section.at(-1).time > 1.7) {
      sections.push(section);
      section = [];
    }
    attack.time = Math.max(0, attack.time - hop / 2);
    attack.level = Math.max(...frameLevels.slice(attack.frame, attack.frame + Math.ceil(0.035 / hop)));
    section.push(attack);
  }
  sections.push(section);
  const notes = sections.flatMap((attacks) =>
    labelBeatSection(buildBeatSection(attacks), channels, buffer.sampleRate),
  );
  return notes.length >= 4 ? { notes } : null;
}

function buildBeatSection(attacks) {
  if (attacks.length < 4) return [];
  const weights = attacks.map((attack, i) => {
    const nearby = attacks.slice(Math.max(0, i - 8), i + 9);
    const onset = attack.strength / median(nearby.map((hit) => hit.strength));
    const loudness = attack.level / median(nearby.map((hit) => hit.level));
    return Math.min(2.4, 0.28 * Math.sqrt(onset) + 0.72 * Math.sqrt(loudness));
  });
  const localPulses = estimateLocalPulses(attacks, weights);
  const paths = attacks.map(() => new Map());
  let best = null;

  for (let end = 1; end < attacks.length; end++) {
    for (let start = end - 1; start >= 0; start--) {
      const gap = attacks[end].time - attacks[start].time;
      if (gap > 1.18) break;
      if (gap < 0.32) continue;

      const candidates = paths[start];
      const half = gap / 2;
      // Allow a missing beat at the established tempo without filling the gap with an input.
      const intervals = [gap];
      if (half >= 0.32 && [...candidates.values()].some((path) => Math.abs(half / path.interval - 1) < 0.12)) {
        intervals.push(half);
      }
      for (const interval of intervals) {
        const missing = interval < gap;
        const pulse = localPulses[end];
        const tempoCost = pulse
          ? 0.6 * Math.max(0, Math.abs(Math.log(interval / pulse)) - 0.055)
          : 0.46 * Math.abs(Math.log(interval / 0.53));
        const strength = (weights[start] + weights[end]) / 2;
        const reward = gap * (strength - tempoCost - (missing ? 0.27 : 0));
        let previous = null;
        let score = missing ? -Infinity : reward;
        for (const path of candidates.values()) {
          const change = Math.abs(Math.log(interval / path.interval));
          const nextScore = path.score + reward - Math.min(0.60, Math.max(0, change - 0.065) * 1.8);
          if (nextScore > score) {
            score = nextScore;
            previous = path;
          }
        }
        const bin = Math.round(interval / 0.025);
        if (score <= (paths[end].get(bin)?.score ?? -Infinity)) continue;
        const path = { start, end, interval, score, previous };
        paths[end].set(bin, path);
        if (!best || score > best.score) best = path;
      }
    }
  }
  if (!best) return [];

  const beats = [];
  for (let path = best; path; path = path.previous) {
    beats.push({ ...attacks[path.end], interval: path.interval });
    if (!path.previous) beats.push({ ...attacks[path.start], interval: path.interval });
  }
  beats.reverse();
  if (beats.length < 4) return [];
  const steady = beats.slice(1).filter((beat, i) => Math.abs(Math.log(beat.interval / beats[i].interval)) < 0.14);
  if (steady.length < (beats.length - 1) * 0.62) return [];

  return beats;
}

function estimateLocalPulses(attacks, weights) {
  const windowLength = 5;
  const windowStep = 1.25;
  const binSize = 0.01;
  const windows = new Map();
  let left = 0;
  let right = 0;

  return attacks.map(({ time }) => {
    const window = Math.round(time / windowStep);
    if (windows.has(window)) return windows.get(window);
    const center = window * windowStep;
    while (left < attacks.length && attacks[left].time < center - windowLength / 2) left++;
    while (right < attacks.length && attacks[right].time < center + windowLength / 2) right++;
    const histogram = new Float32Array(211);
    for (let i = left; i < right; i++) {
      for (let j = i + 1; j < right; j++) {
        const bin = Math.round((attacks[j].time - attacks[i].time) / binSize);
        if (bin >= histogram.length) break;
        histogram[bin] += weights[i] * weights[j];
      }
    }
    const support = (bin) => histogram[bin] + 0.7 * (histogram[bin - 1] + histogram[bin + 1])
      + 0.4 * (histogram[bin - 2] + histogram[bin + 2]);
    let best = 0;
    let pulse = 0;
    for (let bin = 32; bin <= 100; bin++) {
      const period = bin * binSize;
      const direct = support(bin);
      const score = (direct + 0.5 * support(bin * 2))
        / (1 + 0.3 * Math.abs(Math.log(period / 0.53)));
      if (direct >= 3 && score > best) {
        best = score;
        pulse = period;
      }
    }
    windows.set(window, pulse);
    return pulse;
  });
}

function findProminentBeats(beats) {
  const marked = new Set();
  const prominence = beats.map((beat, i) => {
    const nearby = beats.slice(Math.max(0, i - 4), i + 5);
    const volume = beat.level / median(nearby.map((hit) => hit.level));
    const onset = beat.strength / median(nearby.map((hit) => hit.strength));
    return { volume, score: 0.7 * volume + 0.3 * Math.min(onset, 2.4) };
  });
  for (let i = 0; i < beats.length; i++) {
    const { score, volume } = prominence[i];
    const neighbors = Math.max(prominence[i - 1]?.score || 0, prominence[i + 1]?.score || 0);
    const isolated = volume >= 1.6 || (score >= 1.4 && volume >= 1.18);
    if (isolated && score >= neighbors * 1.05) {
      marked.add(i);
    } else if (score >= 1.11 && volume >= 1.04 && score > neighbors * 1.04) {
      const repeats = [2, 3, 4].some((period) =>
        [-2, -1, 1, 2].filter((step) => (prominence[i + step * period]?.score || 0) >= 1.1).length >= 2,
      );
      if (repeats) marked.add(i);
    }
  }
  return marked;
}

function labelBeatSection(beats, channels, sampleRate) {
  const accents = findProminentBeats(beats);
  let previousPitch = null;
  let lastArrow = -2;
  return beats.map(({ time, interval }, i) => {
    const pitch = estimateBeatPitch(channels, sampleRate, time, interval);
    let key = accents.has(i) ? "accent" : "tap";
    if (key === "tap" && pitch && previousPitch && i - lastArrow >= 2
        && time - beats[i - 1].time < interval * 1.6) {
      const change = 12 * Math.log2(pitch / previousPitch);
      // Octave jumps can be caused by a different harmonic becoming louder.
      if (Math.abs(change) >= 2.5 && Math.abs(change) <= 9.5) {
        key = change > 0 ? "swipeUp" : "swipeDown";
        lastArrow = i;
      }
    }
    previousPitch = pitch;
    return { time, interval, key };
  });
}

function estimateBeatPitch(channels, sampleRate, time, interval) {
  const step = Math.max(1, Math.floor(sampleRate / 6000));
  const rate = sampleRate / step;
  const window = Math.min(0.065, interval * 0.16);
  const offsets = [0.048, 0.086, 0.124];
  let previous = null;
  for (const offset of offsets) {
    const pitch = measurePitch(channels, sampleRate, step, rate, time + offset, window);
    if (pitch && previous && Math.abs(12 * Math.log2(previous / pitch)) <= 0.85) {
      return Math.sqrt(previous * pitch);
    }
    previous = pitch;
  }
  return null;
}

function measurePitch(channels, sampleRate, step, rate, startTime, window) {
  const start = Math.round(startTime * sampleRate);
  const length = Math.round(window * rate);
  if (start + length * step > channels[0].length) return null;
  const samples = new Float32Array(length);
  const smoothing = 1 - Math.exp(-2 * Math.PI * 165 / rate);
  let low = 0;
  let power = 0;
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (const channel of channels) {
      for (let offset = 0; offset < step; offset++) sample += channel[start + i * step + offset];
    }
    sample /= channels.length * step;
    low += smoothing * (sample - low);
    samples[i] = sample - low;
    power += samples[i] ** 2;
  }
  if (power / length < 0.000018) return null;

  const minLag = Math.max(2, Math.floor(rate / 1500));
  const maxLag = Math.min(Math.floor(rate / 95), length >> 1);
  const difference = new Float32Array(maxLag + 1);
  let sum = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let distance = 0;
    for (let i = 0; i < length - maxLag; i++) distance += (samples[i] - samples[i + lag]) ** 2;
    sum += distance;
    difference[lag] = sum > 0 ? distance * lag / sum : 1;
    if (lag <= minLag || lag === maxLag) continue;
    const candidate = difference[lag - 1];
    const left = difference[lag - 2];
    const right = difference[lag];
    if (candidate < 0.21 && candidate < left && candidate <= right) {
      const adjustment = (left - right) / (2 * (left + right - 2 * candidate));
      return rate / (lag - 1 + adjustment);
    }
  }
  return measureDominantTone(samples, rate);
}

function measureDominantTone(samples, rate) {
  const windowed = samples.map((sample, i) =>
    sample * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (samples.length - 1))),
  );
  const power = windowed.reduce((sum, sample) => sum + sample ** 2, 0);
  const bands = [];
  for (let midi = 50; midi <= 88; midi++) {
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const coefficient = 2 * Math.cos(2 * Math.PI * frequency / rate);
    let previous = 0;
    let earlier = 0;
    for (const sample of windowed) {
      const current = sample + coefficient * previous - earlier;
      earlier = previous;
      previous = current;
    }
    bands.push({ frequency, energy: previous ** 2 + earlier ** 2 - coefficient * previous * earlier });
  }
  const strongest = bands.reduce((best, band) => band.energy > best.energy ? band : best);
  const runnerUp = Math.max(0, ...bands.filter((band) =>
    Math.abs(12 * Math.log2(band.frequency / strongest.frequency)) > 1.6,
  ).map((band) => band.energy));
  // In a mix, use a single prominent tonal peak only when the other peaks are clearly weaker.
  if (strongest.energy < power * windowed.length * 0.11 || strongest.energy < runnerUp * 1.45) return null;
  return strongest.frequency;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = sorted.length >>> 1;
  if (!sorted.length) return 0;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
