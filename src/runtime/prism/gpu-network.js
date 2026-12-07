// SPDX-License-Identifier: GPL-3.0-only
import * as kernels from "./gpu-kernels.js";
import { preparePrismInputs } from "../prism-inputs.js";

const WIDTH = 256;

function packedFields(raw, schema, table, dimension, ...scalars) {
  const rows = raw.shape[0];
  const width = schema.embedded.length * dimension + schema.flags.length + scalars.reduce((n, field) => n + field.shape[1], 0);
  const data = new Float32Array(rows * width);
  for (let row = 0; row < rows; row += 1) {
    let at = row * width;
    for (let field = 0; field < schema.embedded.length; field += 1) {
      const index = raw.data[row * raw.shape[1] + schema.embedded[field]] + schema.offsets[field];
      data.set(table.subarray(index * dimension, (index + 1) * dimension), at);
      at += dimension;
    }
    for (const column of schema.flags) data[at++] = raw.data[row * raw.shape[1] + column];
    for (const scalar of scalars) {
      const size = scalar.shape[1];
      for (let column = 0; column < size; column += 1) data[at++] = scalar.data[row * size + column];
    }
  }
  return { data, rows, width };
}

/** Fixed FP32 Prism network, without an ONNX parser, optimizer or unrelated ops. */
export async function createPrismGpuNetwork({ metadata, binary, gpu = globalThis.navigator?.gpu }) {
  if (!gpu) throw new Error("WebGPU is unavailable");
  if (metadata.model?.architecture !== "epsilon-prism-v2" || metadata.model.hidden !== WIDTH || metadata.model.layers !== 2) {
    throw new Error("Unsupported Prism network architecture");
  }
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error("No WebGPU adapter");
  const device = await adapter.requestDevice();
  let lost = false;
  let closed = false;
  void device.lost.then(() => { lost = true; });
  const pipelines = {};
  const constants = [];
  const buffers = [];
  const weights = new Float32Array(binary);
  const parameters = metadata.parameters;
  const parameter = (name) => {
    const entry = parameters[name];
    if (!entry || entry.offset + entry.count * 4 > binary.byteLength) throw new Error(`Invalid Prism parameter ${name}`);
    return weights.subarray(entry.offset / 4, entry.offset / 4 + entry.count);
  };
  const offset = (name) => parameters[name].offset / 4;
  const matrixCache = new Map();
  const vectorCache = new Map();
  function upload(data, uniform = false, permanent = false) {
    const size = Math.max(16, Math.ceil(data.byteLength / 16) * 16);
    const buffer = device.createBuffer({ size, usage: (uniform ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE) | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    device.queue.writeBuffer(buffer, 0, data);
    (permanent ? constants : buffers).push(buffer);
    return buffer;
  }
  function allocate(count) {
    const buffer = device.createBuffer({ size: Math.max(16, Math.ceil(count / 4) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    buffers.push(buffer);
    return buffer;
  }
  const allWeights = upload(weights, false, true);
  const dummy = upload(new Float32Array(4), false, true);
  function matrix(name) {
    if (!matrixCache.has(name)) {
      const [rows, columns] = parameters[name].shape;
      const source = parameter(name);
      const transposed = new Float32Array(source.length);
      for (let r = 0; r < rows; r += 1) for (let c = 0; c < columns; c += 1) transposed[c * rows + r] = source[r * columns + c];
      matrixCache.set(name, upload(transposed, false, true));
    }
    return matrixCache.get(name);
  }
  function vector(name) {
    if (!vectorCache.has(name)) vectorCache.set(name, upload(parameter(name), false, true));
    return vectorCache.get(name);
  }
  try {
    await Promise.all(Object.entries(kernels).map(async ([name, code]) => {
      pipelines[name] = await device.createComputePipelineAsync({ label: `Prism ${name}`, layout: "auto", compute: { module: device.createShaderModule({ label: `Prism ${name}`, code }), entryPoint: "main" } });
    }));
    // Create immutable matrices once, rather than retaining temporary request data.
    for (const name of Object.keys(parameters)) {
      if (parameters[name].shape.length === 2 && /_(project[GPTE]?|qkv|output|up|down|tileEntry|query|keyValue|hidden)$/.test(name) && name !== "07gates_output") {
        matrix(name);
      }
    }
  } catch (error) {
    device.destroy();
    throw error;
  }

  function runKernel(command, name, storage, uniform, groups) {
    const pipeline = pipelines[name];
    const padded = new Uint32Array(Math.max(4, Math.ceil(uniform.length / 4) * 4));
    padded.set(uniform);
    const entries = [...storage, upload(padded, true)].map((buffer, binding) => ({ binding, resource: { buffer } }));
    const pass = command.beginComputePass({ label: `Prism ${name}` });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
    pass.dispatchWorkgroups(...groups);
    pass.end();
  }

  function linear(command, input, rows, name, { bias = true, silu = false, residual } = {}) {
    const [n, k] = parameters[name].shape;
    const out = allocate(rows * n);
    runKernel(command, "matmul", [input, matrix(name), bias ? vector(`${name}Bias`) : dummy, residual ?? dummy, out],
      [rows, n, k, Number(bias), Number(silu), Number(Boolean(residual)), 0, 0], [Math.ceil(n / 16), Math.ceil(rows / 16)]);
    return out;
  }
  function norm(command, input, rows, gain) {
    const out = allocate(rows * WIDTH);
    runKernel(command, "norm", [input, allWeights, out], [rows, offset(gain), 0, 0], [rows]);
    return out;
  }
  function ffn(command, input, rows, prefix) {
    const normalized = norm(command, input, rows, `${prefix}ffnNorm`);
    const hidden = linear(command, normalized, rows, `${prefix}up`, { silu: true });
    return linear(command, hidden, rows, `${prefix}down`, { residual: input });
  }

  return {
    async run(raw) {
      if (lost) throw new Error("Prism GPU device was lost");
      if (buffers.length) throw new Error("Overlapping Prism inference is unsupported");
      const transitions = raw.TRANSITION_CATEGORY.shape[0];
      const actions = raw.ACTION_COLUMN.shape[0];
      const tokens = 39 + raw.EVENT_CATEGORY.shape[0];
      if (tokens > 256 || transitions > 256 || actions > 32) throw new Error("Prism observation exceeds published capacity");
      const prepared = preparePrismInputs(raw);
      const command = device.createCommandEncoder();
      let readback;
      let errorScopeOpen = true;
      device.pushErrorScope("validation");
      try {
        const relation = upload(prepared.RELATION_CODES.data);
        let embedded = allocate(tokens * WIDTH);
        let first = 0;
        for (const [kind, suffix, dimension] of [["ROUND", "G", 16], ["SEAT", "P", 16], ["TILE", "T", 8], ["EVENT", "E", 8]]) {
          const category = raw[`${kind}_CATEGORY`];
          if (!category.shape[0]) continue;
          const scalar = raw[`${kind}_SCALAR`];
          const packed = packedFields(category, metadata.schema[kind], parameter(`01stateEmbedding_table${suffix}`), dimension, ...(scalar ? [scalar] : []));
          const projected = linear(command, upload(packed.data), packed.rows, `01stateEmbedding_project${suffix}`);
          command.copyBufferToBuffer(projected, 0, embedded, first * WIDTH * 4, packed.rows * WIDTH * 4);
          first += packed.rows;
        }
        for (let layer = 0; layer < 2; layer += 1) {
          const prefix = `0${layer + 2}encoder${layer}_`;
          const queries = layer === 1 ? 39 : tokens;
          const normalized = norm(command, embedded, tokens, `${prefix}attentionNorm`);
          const qkv = linear(command, normalized, tokens, `${prefix}qkv`);
          const attended = allocate(queries * 128);
          runKernel(command, "attention", [qkv, allWeights, relation, attended], [tokens, queries, offset(`${prefix}relation`), 0], [queries, 8]);
          embedded = linear(command, attended, queries, `${prefix}output`, { residual: embedded });
          embedded = ffn(command, embedded, queries, prefix);
        }
        const states = norm(command, embedded, 39, "04finalNorm_gain");
        const prefix = "05candidate_";
        const packed = packedFields(raw.TRANSITION_CATEGORY, metadata.schema.TRANSITION, parameter(`${prefix}table`), 8, raw.TRANSITION_SCALAR, raw.DISCARD_EXACT);
        const projected = linear(command, upload(packed.data), transitions, `${prefix}project`);
        const tiles = new Uint32Array(transitions);
        for (let t = 0; t < transitions; t += 1) {
          const at = t * raw.TRANSITION_CATEGORY.shape[1];
          tiles[t] = raw.TRANSITION_CATEGORY.data[at + 3] || raw.TRANSITION_CATEGORY.data[at + 1];
        }
        const tileStates = allocate(transitions * WIDTH);
        runKernel(command, "gatherTile", [states, upload(tiles), tileStates], [transitions, 0, 0, 0], [Math.ceil(transitions * WIDTH / 64)]);
        const start = linear(command, tileStates, transitions, `${prefix}tileEntry`, { bias: false, residual: projected });
        const q = linear(command, norm(command, start, transitions, `${prefix}queryNorm`), transitions, `${prefix}query`);
        const kv = linear(command, states, 39, `${prefix}keyValue`);
        const cross = allocate(transitions * 128);
        runKernel(command, "crossAttention", [q, kv, upload(Uint32Array.from(raw.TRANSITION_CODE.data)), allWeights, cross],
          [transitions, offset(`${prefix}codeKey`), offset(`${prefix}codeValue`), 0], [transitions, 8]);
        const z = ffn(command, linear(command, cross, transitions, `${prefix}output`, { residual: start }), transitions, prefix);
        const hidden = linear(command, norm(command, z, transitions, "06discardValue_norm"), transitions, "06discardValue_hidden", { silu: true });
        const b = allocate(transitions);
        runKernel(command, "discardValue", [hidden, upload(Float32Array.from(raw.DISCARD_EXACT.data)), allWeights, b],
          [transitions, offset("06discardValue_output"), offset("06discardValue_exact"), 0], [transitions]);
        const masks = new Float32Array(2 * actions * transitions);
        masks.set(prepared.CHOSEN_MASK.data);
        masks.set(prepared.BASE_MASK.data, actions * transitions);
        const aggregates = allocate(2 * actions * WIDTH);
        runKernel(command, "aggregate", [z, b, upload(masks), aggregates], [transitions, actions, 0, 0], [actions * 2]);
        const gateInputs = allocate(actions * 768);
        runKernel(command, "gateInput", [aggregates, states, allWeights, gateInputs], [actions, offset("07gates_norm"), 0, 0], [actions]);
        const units = linear(command, gateInputs, actions, "07gates_hidden");
        const delta = allocate(actions);
        runKernel(command, "gateDelta", [units, upload(Float32Array.from(raw.ACTION_EXACT.data)), upload(prepared.GATE_KIND.data), allWeights, delta],
          [actions, offset("07gates_kindOffset"), offset("07gates_exactProjection"), offset("07gates_output"), offset("07gates_outputBias"), offset("07gates_exactOutput"), 0, 0], [actions]);
        const scores = allocate(actions);
        runKernel(command, "compose", [b, delta, upload(prepared.VALUE_TRANSITION.data), upload(prepared.COMPOSITION.data), upload(prepared.PIVOT_MASK.data), scores],
          [actions, 0, 0, 0], [Math.ceil(actions / 64)]);
        readback = device.createBuffer({ size: Math.max(16, Math.ceil(actions / 4) * 16), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        command.copyBufferToBuffer(scores, 0, readback, 0, actions * 4);
        device.queue.submit([command.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        const result = new Float32Array(readback.getMappedRange(), 0, actions).slice();
        readback.unmap();
        const error = await device.popErrorScope();
        errorScopeOpen = false;
        if (error) throw new Error(error.message);
        return result;
      } finally {
        if (errorScopeOpen) await device.popErrorScope().catch(() => {});
        readback?.destroy();
        for (const buffer of buffers.splice(0)) buffer.destroy();
      }
    },
    close() {
      if (closed) return;
      closed = true;
      lost = true;
      for (const buffer of constants) buffer.destroy();
      device.destroy();
    },
  };
}
