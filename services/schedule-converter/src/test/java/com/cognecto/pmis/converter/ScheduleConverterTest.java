package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class ScheduleConverterTest
{
   private final ScheduleConverter converter = new ScheduleConverter();

   @Test void refusesAFileThatIsNoScheduleFormat()
   {
      byte[] text = "Just a note, not a schedule.\n".repeat(40).getBytes(StandardCharsets.UTF_8);
      ConversionException ex = assertThrows(ConversionException.class, () -> converter.read(text));
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, ex.kind());
   }

   @Test void readsTheMsProjectSampleAsMpp() throws Exception
   {
      ScheduleConverter.ReadSchedule read = converter.read(Samples.projectMpp());
      assertEquals(SourceFormat.MPP, read.format());
      assertEquals(1, read.projects().size());
   }
}
