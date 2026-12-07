package com.epsilon.prism.policy;

import ai.djl.Device;
import ai.djl.engine.InferenceMode;
import ai.djl.ndarray.NDArray;
import ai.djl.ndarray.NDManager;
import com.epsilon.client.riichi.MjaiRoundState;
import com.epsilon.core.Action;
import com.epsilon.core.PublicObservation;
import com.epsilon.prism.core.Greedy;
import com.epsilon.prism.model.FrozenNetwork;
import com.epsilon.prism.model.NetworkInputs;
import com.epsilon.prism.model.ValidationExport;
import com.epsilon.prism.model.Uploads;
import com.epsilon.prism.observe.ObservationArena;
import com.epsilon.prism.observe.ObservationWriter;
import com.epsilon.prism.play.SnapshotScorer;
import com.google.gson.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;

/** Local experiment bridge. All states are reconstructed from visible MJAI events. */
public final class PrismBridge {
  private record Seat(MjaiRoundState game) {}
  private static final Gson JSON = new Gson();
  private static final int[] RED = {16, 52, 88};

  private static boolean red(int tile) {
    for (int value : RED) if (tile == value) return true;
    return false;
  }

  private static Action action(JsonObject wire) {
    String kind = wire.get("type").getAsString();
    int tile = wire.has("tile") ? wire.get("tile").getAsInt() : -1;
    int type = tile < 0 ? -1 : tile / 4;
    boolean fromDraw = wire.has("tsumogiri") && wire.get("tsumogiri").getAsBoolean();
    return switch (kind) {
      case "discard" -> Action.dahai(type, red(tile), fromDraw);
      case "riichi" -> Action.riichiDahai(type, red(tile), fromDraw);
      case "chi" -> Action.chiSequence(wire.get("low").getAsInt(), type,
                                      wire.get("consumeRed").getAsBoolean());
      case "pon" -> Action.pon(type, wire.get("consumeRed").getAsBoolean());
      case "daiminkan" -> Action.daiminkan(type);
      case "ankan" -> Action.ankan(type);
      case "kakan" -> Action.kakan(type);
      case "tsumo" -> Action.tsumoAgari();
      case "ron" -> Action.ronAgari();
      case "pass" -> Action.pass();
      case "abort_nine" -> Action.kyushuKyuhai();
      default -> throw new IllegalArgumentException("Unknown action " + kind);
    };
  }

  public static void main(String[] args) throws Exception {
    PrintStream protocol = System.out;
    System.setOut(System.err);
    Path model = Path.of(args[0], "m0");
    Path exports = Path.of(args[1]);
    Files.createDirectories(exports);
    ValidationExport.weights(model, exports);
    Map<String, Seat> seats = new HashMap<>();
    int samples = 0;
    try (FrozenNetwork network = FrozenNetwork.load(model, Device.cpu());
         Uploads uploads = network.newUploads();
         BatchEncoder encoder = new BatchEncoder(BatchEncoder.UNBOUNDED, false, BatchEncoder.Memory.DIRECT);
         BufferedReader reader = new BufferedReader(new InputStreamReader(System.in))) {
      ObservationWriter writer = new ObservationWriter();
      ObservationArena arena = new ObservationArena(256);
      protocol.println("{\"ready\":true}");
      for (String line; (line = reader.readLine()) != null;) {
        try {
          JsonObject command = JsonParser.parseString(line).getAsJsonObject();
          String key = command.get("key").getAsString();
          if (command.has("close")) {
            seats.remove(key);
            protocol.println("{\"closed\":true}");
            continue;
          }
          int seat = command.get("seat").getAsInt();
          Seat state = seats.computeIfAbsent(key, ignored -> new Seat(new MjaiRoundState(seat)));
          JsonArray events = new JsonArray();
          for (JsonElement event : command.getAsJsonArray("events")) events.add(event.toString());
          state.game().apply(events);
          List<Action> actions = new ArrayList<>();
          for (JsonElement wire : command.getAsJsonArray("actions")) actions.add(action(wire.getAsJsonObject()));
          PublicObservation observation = new PublicObservation(state.game().round().state(), seat);
          PolicyRequest request = SnapshotScorer.request(observation, actions);
          arena.clear();
          request.capture(writer, arena);
          Encoding encoding = encoder.acquire(List.of(request));
          try {
            encoder.encode(encoding, null).join();
            if (encoding.chunks().size() != 1) throw new IllegalStateException("Expected one chunk");
            try (NDManager scope = network.newScope(); InferenceMode ignored = network.inference()) {
              var batch = encoding.chunks().get(0).batch();
              NetworkInputs inputs = NetworkInputs.of(scope, uploads, batch.input());
              NDArray scores = network.scores(inputs);
              float[] values = scores.toFloatArray();
              int best = Greedy.argmax(values, null, actions.size());
              if (command.has("dump") && command.get("dump").getAsBoolean()) {
                ValidationExport.sample(exports.resolve(String.format("sample-%06d", samples++)), inputs, values);
              }
              JsonObject response = new JsonObject();
              response.addProperty("selected", best);
              response.add("scores", JSON.toJsonTree(values));
              int[] counts = new int[34];
              for (int kind = 0; kind < 34; kind++) counts[kind] = observation.hand(seat).count(kind);
              response.add("hand", JSON.toJsonTree(counts));
              response.addProperty("wall", observation.remainingWallTiles());
              response.addProperty("melds", observation.hand(seat).meldCount());
              state.game().round().completeResponse(
                  com.epsilon.engine.WinLegality.RonStatus.AVAILABLE,
                  actions.contains(Action.ronAgari()), actions.get(best));
              protocol.println(response);
            }
          } finally {
            encoder.release(encoding);
          }
        } catch (Throwable error) {
          error.printStackTrace(System.err);
          JsonObject result = new JsonObject();
          result.addProperty("error", error.toString());
          protocol.println(result);
        }
      }
    }
  }
}
