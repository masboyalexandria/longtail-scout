// Deterministic evidence checker.
//
// Re-extracts every claim value from the source payloads and compares it
// to the value printed in the brief. Raw claims must match exactly;
// derived claims are recomputed from the payload with the named operation.
// Any mismatch, missing payload, or unresolvable path is a hard failure.

function resolvePath(obj, path) {
  let cur = obj;
  for (const key of path) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

const DERIVERS = {
  pct_change_first_last(pairs) {
    const first = pairs[0][1];
    const last = pairs[pairs.length - 1][1];
    return ((last - first) / first) * 100;
  },
  min_of_pairs(pairs) {
    return Math.min(...pairs.map((p) => p[1]));
  },
  max_of_pairs(pairs) {
    return Math.max(...pairs.map((p) => p[1]));
  },
  length(arr) {
    return arr.length;
  },
  sum_reserve_in_usd(poolsData) {
    return poolsData.reduce((s, p) => s + (Number(p.attributes?.reserve_in_usd) || 0), 0);
  },
};

function valuesMatch(expected, actual) {
  if (typeof expected === "number" && typeof actual === "number") {
    if (Number.isInteger(expected) && Number.isInteger(actual)) return expected === actual;
    const scale = Math.max(1, Math.abs(expected), Math.abs(actual));
    return Math.abs(expected - actual) / scale <= 1e-9;
  }
  return expected === actual;
}

/**
 * @param {object} brief brief object from buildBrief
 * @param {object} payloads map of payload name -> payload object
 *   (markets must be the single market row object, matching buildBrief input)
 * @returns {{ ok: boolean, checked: number, failures: Array }}
 */
export function verifyBrief(brief, payloads) {
  const failures = [];
  let checked = 0;
  for (const c of brief.claims) {
    checked++;
    const payload = payloads[c.source.payload];
    if (payload === undefined) {
      failures.push({ key: c.key, reason: `missing payload "${c.source.payload}"`, brief_value: c.value });
      continue;
    }
    const raw = resolvePath(payload, c.source.path);
    if (raw === undefined) {
      failures.push({ key: c.key, reason: `path ${c.source.path.join(".")} not found in payload "${c.source.payload}"`, brief_value: c.value });
      continue;
    }
    let expected;
    if (c.derive) {
      const fn = DERIVERS[c.derive.op];
      if (!fn) {
        failures.push({ key: c.key, reason: `unknown derive op "${c.derive.op}"`, brief_value: c.value });
        continue;
      }
      try {
        expected = fn(raw);
      } catch (err) {
        failures.push({ key: c.key, reason: `derive ${c.derive.op} failed: ${err.message}`, brief_value: c.value });
        continue;
      }
    } else {
      expected = raw;
    }
    if (!valuesMatch(expected, c.value)) {
      failures.push({
        key: c.key,
        reason: "value mismatch",
        brief_value: c.value,
        payload_value: expected,
        source: `${c.source.payload}.${c.source.path.join(".")}`,
      });
    }
  }
  return { ok: failures.length === 0, checked, failures };
}
