// SPDX-License-Identifier: GPL-3.0-only
// Prism v760 single-observation indices and relation encoding.
// Architecture: KoutaChan/Epsilon, epsilon-prism-v760 (see THIRD_PARTY.md).

const GATE_KINDS = new Map([[1, 0], [2, 1], [3, 2], [4, 3], [5, 4], [6, 5]]);

function tileRelation(q, k) {
  if (q === k) return 0;
  if (q < 27 && k < 27) {
    if (Math.floor(q / 9) === Math.floor(k / 9)) {
      const delta = k - q;
      return delta < 0 ? delta + 9 : delta + 8;
    }
    return q % 9 === k % 9 ? 17 : 18;
  }
  if (q < 27 || k < 27) return 22;
  if (q < 31 && k < 31) return 19;
  if (q >= 31 && k >= 31) return 20;
  return 21;
}

/** Seven unpacked 4-bit relation segments, [7, tokens, tokens]. */
export function prismRelationCodes({ data, shape }) {
  const [count, width] = shape;
  if (width !== 9 || count < 39) throw new Error("Invalid Prism relation attributes");
  const size = count * count;
  const codes = new Uint32Array(7 * size);
  const type = (index) => index === 0 ? 0 : index < 5 ? 1 : index < 39 ? 2 : 3;
  const phase = (event, reach) => reach > 0 ? 1 + Number(event >= reach) + Number(event > reach) : 0;
  const now = data[2];
  for (let q = 0; q < count; q += 1) {
    const qi = q * width;
    const qt = type(q);
    const [tileQ, ownerQ, eventQ, , discardQ, linkQ] = data.slice(qi, qi + 6);
    for (let k = 0; k < count; k += 1) {
      const ki = k * width;
      const kt = type(k);
      const [tileK, ownerK, eventK, reachK, , linkK] = data.slice(ki, ki + 6);
      const at = q * count + k;
      codes[at] = qt * 4 + kt;
      if (tileQ > 0 && tileK > 0) {
        const relation = tileRelation(tileQ - 1, tileK - 1);
        codes[(relation < 15 ? 1 : 2) * size + at] = relation < 15 ? relation + 1 : relation - 14;
      }
      codes[3 * size + at] = (ownerQ > 0 && ownerK > 0
        ? (ownerK - ownerQ + 4) % 4 + 1 : ownerK > 0 ? ownerK + 4 : ownerQ > 0 ? ownerQ + 8 : 0);
      codes[4 * size + at] = (kt === 3
        ? phase(eventK, reachK) + 1 + 4 * Number(discardQ > 0 && eventK > discardQ)
        : qt === 3 && kt === 1 ? phase(eventQ, reachK) + 9 : 0);
      if (qt === 3 && kt === 3) {
        const delta = eventK - eventQ;
        const distance = Math.abs(delta);
        const step = Number(distance >= 1) + Number(distance >= 2) + Number(distance >= 4) + Number(distance >= 8);
        codes[5 * size + at] = Math.sign(delta) * step + 5;
      } else if (kt === 3) {
        const age = now - eventK;
        codes[5 * size + at] = 10 + Number(age >= 5) + Number(age >= 9) + Number(age >= 17);
      }
      let safety = 0;
      if (qt === 3 && kt === 3) {
        safety = linkQ > 0 && linkQ === eventK ? 1 : linkK > 0 && linkK === eventQ ? 2 : 0;
      } else if (qt === 1 && kt === 2 && ownerQ > 1) {
        safety = data[ki + 6 + ownerQ - 2] + 3;
      } else if (qt === 2 && kt === 1 && ownerK > 1) {
        safety = data[qi + 6 + ownerK - 2] + 7;
      }
      codes[6 * size + at] = safety;
    }
  }
  return { data: codes, shape: [7, count, count], type: "uint32" };
}

/** Prepare host-only action composition without adding approximated features. */
export function preparePrismInputs(raw) {
  const columns = raw.ACTION_COLUMN;
  const n = columns.shape[0];
  const t = raw.TRANSITION_CATEGORY.shape[0];
  if (columns.shape[1] !== 6 || n < 1 || t < 1) throw new Error("Invalid Prism action columns");
  const col = (action, field) => columns.data[action * 6 + field];
  const first = (action) => col(col(action, 5), 1);
  const chosen = new Float32Array(n * t);
  const base = new Float32Array(n * t);
  const kinds = new Uint32Array(n);
  const values = new Uint32Array(n);
  const composition = new Float32Array(n * 4);
  const pivot = new Float32Array(n);
  for (let a = 0; a < n; a += 1) {
    const start = first(a);
    const count = col(col(a, 5), 2);
    const role = col(a, 3);
    chosen.fill(1, a * t + start, a * t + start + count);
    values[a] = start;
    kinds[a] = GATE_KINDS.get(role) ?? 0;
    if (role === 0) {
      composition[a * 4] = 1;
      pivot[a] = 1;
      base[a * t + start] = 1;
    } else if (role === 1) {
      composition[a * 4 + 1] = 1;
      pivot[a] = 1;
      const dama = first(col(a, 4));
      values[a] = dama;
      base[a * t + dama] = 1;
    } else if (role === 2 || role === 5) {
      composition[a * 4 + 2] = 1;
      base[a * t + first(col(a, 4))] = 1;
    } else if (role === 3 || role === 4 || role === 6) {
      composition[a * 4 + 3] = 1;
      for (let d = 0; d < n; d += 1) {
        if (col(d, 3) === 0 && col(d, 5) === d) base[a * t + first(d)] = 1;
      }
    } else if (role === 7) {
      base[a * t + start] = 1;
    } else throw new Error("Unknown Prism action role");
  }
  return {
    RELATION_CODES: prismRelationCodes(raw.RELATION),
    CHOSEN_MASK: { data: chosen, shape: [n, t], type: "float32" },
    BASE_MASK: { data: base, shape: [n, t], type: "float32" },
    GATE_KIND: { data: kinds, shape: [n], type: "uint32" },
    VALUE_TRANSITION: { data: values, shape: [n], type: "uint32" },
    COMPOSITION: { data: composition, shape: [n, 4], type: "float32" },
    PIVOT_MASK: { data: pivot, shape: [n], type: "float32" },
  };
}
