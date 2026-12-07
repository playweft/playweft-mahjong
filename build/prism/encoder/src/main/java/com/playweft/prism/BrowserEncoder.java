package com.playweft.prism;

import com.epsilon.client.riichi.MjaiRoundState;
import com.epsilon.core.Action;
import com.epsilon.core.PublicObservation;
import com.epsilon.engine.EngineDecisionKind;
import com.epsilon.engine.WinLegality;
import com.epsilon.prism.Limits;
import com.epsilon.prism.input.*;
import com.epsilon.prism.input.InputSchema.*;
import com.epsilon.prism.observe.*;
import com.google.gson.*;
import java.nio.ByteBuffer;
import java.util.*;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSByRef;

/** JSON boundary for the original GPL-3.0 Epsilon observation encoder. */
public final class BrowserEncoder {
  private static final Map<String, MjaiRoundState> seats = new HashMap<>();
  private static final ObservationWriter writer = new ObservationWriter();
  private static final ObservationArena arena = new ObservationArena(256);
  private static Tokenizer tokenizer;
  private static final InputWriter input = new InputWriter();
  private static final BatchPlan.Capacity capacity = new BatchPlan.Capacity(1, Limits.MAX_EVENT_TOKENS, Limits.MAX_TRANSITIONS, Limits.MAX_LEGAL_ACTIONS);
  private static final HostBatch batch = new HostBatch(capacity, ByteBuffer.allocate(BatchPlan.maxBytes(capacity)));

  private static Action action(JsonObject wire) {
    String kind = wire.get("type").getAsString();
    int tile = wire.has("tile") ? wire.get("tile").getAsInt() : -1;
    int type = tile < 0 ? -1 : tile / 4;
    boolean red = tile == 16 || tile == 52 || tile == 88;
    boolean draw = wire.has("tsumogiri") && wire.get("tsumogiri").getAsBoolean();
    return switch (kind) {
      case "discard" -> Action.dahai(type, red, draw);
      case "riichi" -> Action.riichiDahai(type, red, draw);
      case "chi" -> Action.chiSequence(wire.get("low").getAsInt(), type, wire.get("consumeRed").getAsBoolean());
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

  @JSExport
  public static void initialize(@JSByRef byte[] table) {
    com.epsilon.calculate.table.ShapeTableInput.data = table;
    tokenizer = new Tokenizer();
  }

  @JSExport
  public static String encode(String json) {
    JsonObject command = JsonParser.parseString(json).getAsJsonObject();
    String key = command.get("key").getAsString();
    if (command.has("close")) { seats.remove(key); return "{}"; }
    int seat = command.get("seat").getAsInt();
    MjaiRoundState game = seats.computeIfAbsent(key, ignored -> new MjaiRoundState(seat));
    JsonArray events = new JsonArray();
    for (JsonElement event : command.getAsJsonArray("events")) events.add(event.toString());
    game.apply(events);
    // Independent reviews reconstruct public history afresh. Declining ron is
    // private and absent from that history, so restore only the observer's
    // authoritative current furiten flag before capturing the observation.
    if (command.has("furiten") && command.get("furiten").getAsBoolean()) {
      game.round().state().enterTemporaryFuriten(seat);
    }
    List<Action> legal = new ArrayList<>();
    for (JsonElement wire : command.getAsJsonArray("actions")) legal.add(action(wire.getAsJsonObject()));
    PublicObservation view = new PublicObservation(game.round().state(), seat);
    arena.clear();
    int base = writer.capture(view, EngineDecisionKind.of(view, legal), legal, arena);
    Observation observation = new Observation().bind(arena.words(), base);
    batch.plan().clear();
    if (batch.plan().add(observation) != 0) throw new IllegalStateException("Observation exceeds capacity");
    batch.plan().seal();
    tokenizer.write(observation, input.bind(batch, 0));
    JsonObject output = new JsonObject();
    for (Tensor tensor : Tensor.values()) {
      JsonObject entry = new JsonObject();
      JsonArray shape = new JsonArray();
      int rows = batch.plan().count(tensor.axis());
      shape.add(rows); shape.add(tensor.width());
      entry.add("shape", shape);
      JsonArray data = new JsonArray();
      int offset = batch.plan().offset(tensor);
      for (int i = 0; i < rows * tensor.width(); i++) {
        int at = offset + i * tensor.element().bytes();
        switch (tensor.element()) {
          case U8 -> data.add(batch.blob().get(at) & 255);
          case BF16 -> data.add(Float.intBitsToFloat((batch.blob().getShort(at) & 65535) << 16));
          case FP32 -> data.add(batch.blob().getFloat(at));
          case I32 -> data.add(batch.blob().getInt(at));
        }
      }
      entry.add("data", data); output.add(tensor.name(), entry);
    }
    return output.toString();
  }

  @JSExport
  public static void accept(String json, int selected) {
    JsonObject command = JsonParser.parseString(json).getAsJsonObject();
    List<Action> legal = new ArrayList<>();
    for (JsonElement wire : command.getAsJsonArray("actions")) legal.add(action(wire.getAsJsonObject()));
    seats.get(command.get("key").getAsString()).round().completeResponse(WinLegality.RonStatus.AVAILABLE,
      legal.contains(Action.ronAgari()), legal.get(selected));
  }

  public static void main(String[] args) {}
}
