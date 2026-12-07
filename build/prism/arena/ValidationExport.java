package com.epsilon.prism.model;

import ai.djl.Device;
import ai.djl.ndarray.NDArray;
import ai.djl.ndarray.NDManager;
import ai.djl.ndarray.types.DataType;
import com.epsilon.prism.input.InputSchema;
import com.epsilon.prism.input.InputSchema.*;
import com.epsilon.network.NetworkRuntime;
import com.google.gson.*;
import java.io.*;
import java.nio.*;
import java.nio.file.*;
import java.util.*;

/** Dumps the author's tensors and schema for independent conversion verification. */
public final class ValidationExport {
  private static final Gson JSON = new Gson();

  private static final class Bundle implements AutoCloseable {
    private final Path path;
    private final OutputStream stream;
    private final Map<String, Object> manifest = new LinkedHashMap<>();
    private int offset;
    Bundle(Path path) throws IOException {
      this.path = path;
      this.stream = Files.newOutputStream(Path.of(path + ".bin"));
    }
    void tensor(String name, NDArray value) throws IOException {
      float[] data = value.toType(DataType.FLOAT32, false).toFloatArray();
      ByteBuffer bytes = ByteBuffer.allocate(data.length * 4).order(ByteOrder.LITTLE_ENDIAN);
      bytes.asFloatBuffer().put(data);
      stream.write(bytes.array());
      manifest.put(name, Map.of("shape", value.getShape().getShape(), "offset", offset, "count", data.length));
      offset += data.length * 4;
    }
    public void close() throws IOException {
      stream.close();
      Files.writeString(Path.of(path + ".json"), JSON.toJson(manifest));
    }
  }

  public static void weights(Path model, Path output) throws Exception {
    NetworkRuntime.initialize();
    try (NDManager manager = NDManager.newBaseManager(Device.cpu(), "PyTorch");
         Bundle bundle = new Bundle(output.resolve("weights"))) {
      PrismNetwork network = PrismNetwork.load(model, manager);
      for (var parameter : network.getParameters()) {
        bundle.tensor(parameter.getKey(), parameter.getValue().getArray());
      }
    }
    Map<String, Object> schema = new LinkedHashMap<>();
    for (TokenType type : TokenType.values()) schema.put(type.name(), pack(type.pack()));
    schema.put("TRANSITION", pack(FieldPack.TRANSITION));
    schema.put("row_columns", Arrays.stream(RowColumn.values()).map(Enum::name).toList());
    schema.put("action_columns", Arrays.stream(ActionColumn.values()).map(Enum::name).toList());
    schema.put("action_roles", Arrays.stream(ActionRole.values()).map(Enum::name).toList());
    schema.put("gate_roles", Arrays.stream(ActionRole.values()).filter(ActionRole::gate).map(Enum::name).toList());
    schema.put("transition_columns", Arrays.stream(TransitionField.values()).map(x -> Map.of("name", x.name(), "column", InputSchema.TRANSITION.column(x))).toList());
    Files.writeString(output.resolve("schema.json"), JSON.toJson(schema));
  }

  private static Map<String,Object> pack(FieldPack fields) {
    return Map.of("embedded", fields.embeddedColumns(), "offsets", fields.namespaceOffsets(),
                  "flags", fields.flagColumns());
  }

  public static void sample(Path path, NetworkInputs inputs, float[] scores) throws IOException {
    try (Bundle bundle = new Bundle(path)) {
      for (var entry : inputs.tensors().entrySet()) bundle.tensor(entry.getKey().name(), entry.getValue());
      BatchIndex index = inputs.index(Pass.inference(Precision.FLOAT32));
      bundle.tensor("CODES", RelationClass.codes(inputs, index));
      try (NDArray output = inputs.manager().create(scores)) {
        bundle.tensor("SCORES", output);
      }
    }
  }
}
