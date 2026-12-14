package com.cognecto.pmis.converter;

import com.fasterxml.jackson.core.io.JsonStringEncoder;

/** Small JSON helpers for the hand-written bodies (errors, health). */
final class Json
{
   private Json()
   {
   }

   static String quote(String value)
   {
      return "\"" + new String(JsonStringEncoder.getInstance().quoteAsString(value)) + "\"";
   }
}
