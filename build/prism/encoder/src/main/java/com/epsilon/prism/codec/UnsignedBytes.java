package com.epsilon.prism.codec;
import java.util.Objects;
/** Equivalent scalar check for browsers, which do not implement VarHandle. */
public final class UnsignedBytes {
  public static boolean allAtMost(byte[] values, byte[] limits, int length) {
    Objects.checkFromIndexSize(0, length, values.length);
    Objects.checkFromIndexSize(0, length, limits.length);
    for (int i = 0; i < length; i++) if ((values[i] & 255) > (limits[i] & 255)) return false;
    return true;
  }
}
