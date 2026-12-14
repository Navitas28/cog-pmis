package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.fail;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Random;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * Damaged and hostile files: every one is refused with a message for people (415 or 422), or, when what is left
 * still reads, gives a document that keeps the contract. Never another exception, never a hang.
 */
class FuzzTest
{
   private final SchedulePipeline pipeline = new SchedulePipeline();
   /** Rounds of random corruption per file; raise with -Dfuzz.rounds=500 for a longer local run. */
   private static final int ROUNDS = Integer.getInteger("fuzz.rounds", 20);

   /** Refused with a ConversionException, or converted into a valid document. */
   private void assertRefusedOrValid(byte[] bytes, String what)
   {
      assertTimeoutPreemptively(Duration.ofSeconds(20), () -> {
         try
         {
            Pipeline.Result result = pipeline.convert(bytes, new Pipeline.Request("fuzz", Pipeline.Output.SCHEDULE_DOCUMENT));
            Contract.assertValid(result.body());
         }
         catch (ConversionException ex)
         {
            assertFalse(ex.getMessage().isBlank());
         }
         catch (Throwable ex)
         {
            fail(what + ": " + ex, ex);
         }
      }, what);
   }

   private ConversionException.Kind refusal(byte[] bytes)
   {
      return assertThrows(ConversionException.class, () -> pipeline.convert(bytes, new Pipeline.Request("fuzz", Pipeline.Output.SCHEDULE_DOCUMENT))).kind();
   }

   static Stream<String> committedSamples()
   {
      return Stream.of("p6/p6-sample.xer", "p6/p6-sample.pmxml", "mpxj/percent-complete-8.4.xer", "mpxj/percent-complete-8.4.pmxml");
   }

   @ParameterizedTest @MethodSource("committedSamples")
   void truncatedP6FilesAreRefusedOrStillValid(String resource)
   {
      byte[] bytes = Samples.resource(resource);
      for (int cut : cuts(bytes.length))
      {
         assertRefusedOrValid(Arrays.copyOf(bytes, cut), resource + " cut at " + cut);
      }
   }

   @Test void truncatedMppIsRefusedOrStillValid()
   {
      byte[] bytes = Samples.projectMpp();
      for (int cut : cuts(bytes.length))
      {
         assertRefusedOrValid(Arrays.copyOf(bytes, cut), "project.mpp cut at " + cut);
      }
   }

   @Test void mppWithCorruptedBytesIsRefusedOrStillValid()
   {
      byte[] original = Samples.projectMpp();
      Random random = new Random(Long.getLong("fuzz.seed", 42));
      for (int round = 0; round < ROUNDS; round++)
      {
         byte[] bytes = original.clone();
         for (int i = 0; i < 50; i++)
         {
            bytes[512 + random.nextInt(bytes.length - 512)] = (byte) random.nextInt(256);
         }
         assertRefusedOrValid(bytes, "project.mpp corrupted, round " + round);
      }
   }

   @ParameterizedTest @MethodSource("committedSamples")
   void p6FilesWithCorruptedBytesAreRefusedOrStillValid(String resource)
   {
      byte[] original = Samples.resource(resource);
      Random random = new Random(Long.getLong("fuzz.seed", 7));
      for (int round = 0; round < ROUNDS; round++)
      {
         byte[] bytes = original.clone();
         for (int i = 0; i < 30; i++)
         {
            bytes[64 + random.nextInt(bytes.length - 64)] = (byte) random.nextInt(256);
         }
         assertRefusedOrValid(bytes, resource + " corrupted, round " + round);
      }
   }

   @Test void randomGarbageIsNotAScheduleFormat()
   {
      Random random = new Random(1);
      for (int size : new int[] { 0, 1, 100, 511, 512, 4096, 1_000_000 })
      {
         byte[] bytes = new byte[size];
         random.nextBytes(bytes);
         if (size > 0 && (bytes[0] == '<' || Character.isWhitespace(bytes[0])))
         {
            bytes[0] = 'x';
         }
         assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(bytes), "garbage of " + size + " bytes");
      }
   }

   @ParameterizedTest @ValueSource(strings = { "OLE", "ERMHDR", "MPX", "XML", "PMXML" })
   void garbageBehindAnAllowedHeaderIsRefused(String header)
   {
      byte[] start = switch (header)
      {
         case "OLE" -> new byte[] { (byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1 };
         case "ERMHDR" -> "ERMHDR\t19.12\t2026-01-01\tProject\tadmin\n".getBytes(StandardCharsets.US_ASCII);
         case "MPX" -> "MPX,Microsoft Project for Windows,4.0,ANSI\n".getBytes(StandardCharsets.US_ASCII);
         case "XML" -> "<?xml version=\"1.0\"?><Project xmlns=\"http://schemas.microsoft.com/project\"><Title>x</Title>".getBytes(StandardCharsets.US_ASCII);
         default -> "<?xml version=\"1.0\"?><APIBusinessObjects xmlns=\"http://xmlns.oracle.com/Primavera/P6/V8.4/API/BusinessObjects\">".getBytes(StandardCharsets.US_ASCII);
      };
      Random random = new Random(header.hashCode());
      for (int round = 0; round < 10; round++)
      {
         byte[] tail = new byte[2000 + random.nextInt(20000)];
         random.nextBytes(tail);
         byte[] bytes = Arrays.copyOf(start, start.length + tail.length);
         System.arraycopy(tail, 0, bytes, start.length, tail.length);
         assertRefusedOrValid(bytes, header + " + garbage, round " + round);
      }
   }

   @Test void formatsOutsideTheAllowlistNeverReachTheirReaders() throws Exception
   {
      ByteArrayOutputStream zip = new ByteArrayOutputStream();
      try (ZipOutputStream out = new ZipOutputStream(zip))
      {
         out.putNextEntry(new ZipEntry("project.xer"));
         out.write(Samples.resource("p6/p6-sample.xer"));
         out.closeEntry();
      }
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded(zip.toByteArray())), "zip archives (MPXJ would unpack them)");
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded("SQLite format 3\0".getBytes(StandardCharsets.US_ASCII))), "SQLite databases");
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded(new byte[] { 0x00, 0x01, 0x00, 0x00, 'S', 't', 'a', 'n', 'd', 'a', 'r', 'd', ' ', 'J', 'e', 't', ' ', 'D', 'B' })), "Access databases");
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded(new byte[] { 'M', 'Z' })), "executables");
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded("<?xml version=\"1.0\"?><project name=\"p\" mrproject-version=\"2\">".getBytes(StandardCharsets.US_ASCII))), "Planner XML");
      assertEquals(ConversionException.Kind.UNSUPPORTED_FORMAT, refusal(padded("<?xml version=\"1.0\"?><project name=\"p\" webLink=\"x\">".getBytes(StandardCharsets.US_ASCII))), "GanttProject XML");
   }

   @Test void xmlWithAnExternalEntityIsRefusedWithoutReadingIt()
   {
      String xml = "<?xml version=\"1.0\"?><!DOCTYPE Project [<!ENTITY secret SYSTEM \"file:///etc/passwd\">]>"
         + "<Project xmlns=\"http://schemas.microsoft.com/project\"><SaveVersion>14</SaveVersion><Title>&secret;</Title><Tasks/></Project>" + " ".repeat(600);
      ConversionException ex = assertThrows(ConversionException.class, () -> pipeline.convert(xml.getBytes(StandardCharsets.UTF_8), new Pipeline.Request("x.xml", Pipeline.Output.SCHEDULE_DOCUMENT)));
      assertFalse(ex.getMessage().contains("root:"));
   }

   @Test void entityExpansionIsRefused()
   {
      StringBuilder xml = new StringBuilder("<?xml version=\"1.0\"?><!DOCTYPE Project [<!ENTITY a \"aaaaaaaaaa\">");
      for (int i = 1; i < 12; i++)
      {
         xml.append("<!ENTITY a").append(i).append(" \"").append(("&a" + (i == 1 ? "" : String.valueOf(i - 1)) + ";").repeat(10)).append("\">");
      }
      xml.append("]><Project xmlns=\"http://schemas.microsoft.com/project\"><SaveVersion>14</SaveVersion><Title>&a11;</Title></Project>");
      assertTimeoutPreemptively(Duration.ofSeconds(10), () -> assertThrows(ConversionException.class, () -> pipeline.convert(xml.toString().getBytes(StandardCharsets.UTF_8), new Pipeline.Request("x.xml", Pipeline.Output.SCHEDULE_DOCUMENT))));
   }

   @Test void deeplyNestedXmlIsRefused()
   {
      String xml = "<?xml version=\"1.0\"?><APIBusinessObjects>" + "<a>".repeat(200_000) + "</a>".repeat(200_000) + "</APIBusinessObjects>";
      assertRefusedOrValid(xml.getBytes(StandardCharsets.UTF_8), "200,000 nested elements");
   }

   /** Cut points across the whole file, denser near the start where headers live. */
   private static int[] cuts(int length)
   {
      return IntStream.concat(IntStream.of(0, 1, 16, 100, 511, 512, 513, 1024, 4096), IntStream.rangeClosed(1, 12).map(i -> (int) ((long) length * i / 13)))
         .filter(c -> c < length).distinct().sorted().toArray();
   }

   /** Pads to MPXJ's 512 byte detection window, so the header is what decides. */
   private static byte[] padded(byte[] start)
   {
      return start.length >= 600 ? start : Arrays.copyOf(start, 600);
   }
}
