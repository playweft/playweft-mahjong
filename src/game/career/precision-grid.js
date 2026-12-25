// Precision quadrature shared by single-action recommendations and the offline benchmark.
export function precisionGrid(resolution, valueUnit) {
  const nodes = Array.from({ length: resolution }, (_, i) => (1 - Math.cos(Math.PI * i / (resolution - 1))) / 2);
  for (let exponent = 2; exponent < 14; exponent += .5) nodes.push(1 - 10 ** -exponent);
  const r = Float64Array.from([...new Set(nodes)].sort((a, b) => a - b));
  const widths = r.map((v, i) => (i === r.length - 1 ? 1 : (v + r[i + 1]) / 2) -
    (i === 0 ? 0 : (r[i - 1] + v) / 2));
  const beta = r.map((v) => v === 1 ? Infinity : 2 * Math.atanh(v) / valueUnit);
  return { r, beta, widths };
}

export function prismSkillProbabilities(model, observation, component) {
  const beta = model.beta[component];
  const q = observation.losses.map((loss) => beta === Infinity ? Number(loss === 0) : Math.exp(-beta * loss));
  const total = q.reduce((a, b) => a + b, 0);
  return q.map((v) => v / total);
}
