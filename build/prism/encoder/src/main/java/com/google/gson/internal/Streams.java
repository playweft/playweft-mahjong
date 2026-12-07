package com.google.gson.internal;
import com.google.gson.*;
import com.google.gson.stream.*;
import java.io.*;
/** JSON tree codec without Gson's unrelated reflective type adapters. */
public final class Streams {
  public static JsonElement parse(JsonReader reader) throws JsonParseException {
    try { return read(reader); }
    catch (IOException error) { throw new JsonIOException(error); }
  }
  private static JsonElement read(JsonReader reader) throws IOException {
    switch (reader.peek()) {
      case BEGIN_ARRAY: {
        JsonArray array = new JsonArray(); reader.beginArray();
        while (reader.hasNext()) array.add(read(reader)); reader.endArray(); return array;
      }
      case BEGIN_OBJECT: {
        JsonObject object = new JsonObject(); reader.beginObject();
        while (reader.hasNext()) object.add(reader.nextName(), read(reader)); reader.endObject(); return object;
      }
      case STRING: return new JsonPrimitive(reader.nextString());
      case NUMBER: return new JsonPrimitive(new LazilyParsedNumber(reader.nextString()));
      case BOOLEAN: return new JsonPrimitive(reader.nextBoolean());
      case NULL: reader.nextNull(); return JsonNull.INSTANCE;
      default: throw new JsonSyntaxException("Unexpected JSON token");
    }
  }
  public static void write(JsonElement value, JsonWriter writer) throws IOException {
    if (value == null || value.isJsonNull()) writer.nullValue();
    else if (value.isJsonArray()) {
      writer.beginArray(); for (JsonElement item : value.getAsJsonArray()) write(item, writer); writer.endArray();
    } else if (value.isJsonObject()) {
      writer.beginObject(); for (var item : value.getAsJsonObject().entrySet()) { writer.name(item.getKey()); write(item.getValue(), writer); } writer.endObject();
    } else {
      JsonPrimitive primitive = value.getAsJsonPrimitive();
      if (primitive.isBoolean()) writer.value(primitive.getAsBoolean());
      else if (primitive.isNumber()) writer.value(primitive.getAsNumber());
      else writer.value(primitive.getAsString());
    }
  }
  public static Writer writerForAppendable(Appendable appendable) {
    if (appendable instanceof Writer writer) return writer;
    return new Writer() {
      public void write(char[] chars, int offset, int length) throws IOException { appendable.append(new String(chars, offset, length)); }
      public void close() {} public void flush() {}
    };
  }
}
