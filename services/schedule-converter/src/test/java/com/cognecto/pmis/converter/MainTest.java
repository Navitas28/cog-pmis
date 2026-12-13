package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The command line: {@code convert <in> <out>}, for running the converter as a child process or a batch job. */
class MainTest
{
   @TempDir Path dir;
   private final ByteArrayOutputStream err = new ByteArrayOutputStream();

   private int run(String... args)
   {
      return Main.run(args, new PrintStream(err, true, StandardCharsets.UTF_8));
   }

   @Test void convertWritesTheScheduleDocument() throws Exception
   {
      Path in = dir.resolve("project.mpp");
      Files.write(in, Samples.projectMpp());
      Path out = dir.resolve("project.json");
      assertEquals(0, run("convert", in.toString(), out.toString()));
      var doc = Contract.assertValid(Files.readAllBytes(out));
      assertEquals("project.mpp", doc.at("/source/fileName").asText());
   }

   @Test void convertCanWriteMspdi() throws Exception
   {
      Path in = dir.resolve("project.mpp");
      Files.write(in, Samples.projectMpp());
      Path out = dir.resolve("project.xml");
      assertEquals(0, run("convert", "--format=mspdi", in.toString(), out.toString()));
      assertTrue(Files.readString(out).contains("<Project"));
   }

   @Test void anUnsupportedFileExitsWithItsOwnCodeAndTheMessage() throws Exception
   {
      Path in = dir.resolve("notes.txt");
      Files.writeString(in, "not a schedule\n".repeat(100));
      Path out = dir.resolve("out.json");
      assertEquals(Main.EXIT_UNSUPPORTED, run("convert", in.toString(), out.toString()));
      assertTrue(err.toString(StandardCharsets.UTF_8).contains("not a schedule format"));
      assertFalse(Files.exists(out));
   }

   @Test void anUnreadableFileExitsWithItsOwnCode() throws Exception
   {
      Path in = dir.resolve("broken.xer");
      Files.writeString(in, "ERMHDR\t8.0\n" + "%T\tTASK\n%F\ttask_id\n%R\tbroken\n".repeat(50));
      assertEquals(Main.EXIT_UNREADABLE, run("convert", in.toString(), dir.resolve("out.json").toString()));
      assertTrue(err.toString(StandardCharsets.UTF_8).contains("Primavera P6 XER file could not be read"));
   }

   @Test void wrongArgumentsPrintUsage()
   {
      assertEquals(Main.EXIT_USAGE, run("convert", "only-one"));
      assertTrue(err.toString(StandardCharsets.UTF_8).contains("Usage"));
   }
}
