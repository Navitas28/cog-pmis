package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

/** Surefire runs the tests with -Xmx256m, the converter's production heap (see pom.xml). */
class PerformanceTest
{
   @Test void aTwentyThousandActivityXerConvertsInUnderFiveSecondsIn256Megabytes() throws Exception
   {
      long maxHeapMb = Runtime.getRuntime().maxMemory() / (1024 * 1024);
      assertTrue(maxHeapMb <= 256, "run with -Xmx256m, was " + maxHeapMb + " MB");
      byte[] xer = P6Samples.xer(P6Samples.large(20_000));

      long started = System.nanoTime();
      Pipeline.Result result = new SchedulePipeline().convert(xer, new Pipeline.Request("large.xer", Pipeline.Output.SCHEDULE_DOCUMENT));
      long millis = (System.nanoTime() - started) / 1_000_000;

      System.out.printf("20,000-activity XER (%,d bytes) converted in %,d ms to %,d bytes of JSON, heap %d MB%n", xer.length, millis, result.body().length, maxHeapMb);
      assertTrue(millis < 5_000, "took " + millis + " ms");
      JsonNode project = Contract.JSON.readTree(result.body()).get("projects").get(0);
      assertEquals(20_000, project.get("activities").size());
      assertEquals(18_000, project.get("relationships").size());
   }
}
