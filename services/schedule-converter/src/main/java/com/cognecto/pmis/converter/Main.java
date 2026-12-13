package com.cognecto.pmis.converter;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Logger;

/**
 * Entry point. {@code serve} (the default) runs the HTTP service; {@code convert [--format=mspdi] <in> <out>}
 * converts one file, so the same jar can run as a child process, a batch job or a function without new code.
 */
public final class Main
{
   static final int EXIT_OK = 0;
   static final int EXIT_USAGE = 64;
   static final int EXIT_UNSUPPORTED = 65;
   static final int EXIT_UNREADABLE = 66;
   static final int EXIT_TOO_LARGE = 67;
   static final int EXIT_IO = 74;

   static
   {
      // POI logs through Log4j's API; without a provider it complains on every start.
      System.setProperty("log4j2.loggerContextFactory", "org.apache.logging.log4j.simple.SimpleLoggerContextFactory");
   }

   private Main()
   {
   }

   public static void main(String[] args) throws Exception
   {
      if (args.length == 0 || args[0].equals("serve"))
      {
         ConverterServer.Config config = ConverterServer.Config.fromEnvironment();
         ConverterServer server = ConverterServer.start(config, new SchedulePipeline());
         Logger.getLogger(Main.class.getName()).info("Schedule converter " + Versions.converter() + " (MPXJ " + Versions.mpxj() + ") listening on port " + server.port());
         Thread.currentThread().join();
         return;
      }
      System.exit(run(args, System.err));
   }

   /** Runs a command line command and returns the exit code. */
   static int run(String[] args, PrintStream err)
   {
      if (args.length == 0 || !args[0].equals("convert"))
      {
         return usage(err);
      }
      Pipeline.Output output = Pipeline.Output.SCHEDULE_DOCUMENT;
      List<String> files = new ArrayList<>();
      for (int i = 1; i < args.length; i++)
      {
         switch (args[i])
         {
            case "--format=mspdi" -> output = Pipeline.Output.MSPDI;
            case "--format=json" -> output = Pipeline.Output.SCHEDULE_DOCUMENT;
            default -> files.add(args[i]);
         }
      }
      if (files.size() != 2)
      {
         return usage(err);
      }
      Path in = Paths.get(files.get(0));
      Path out = Paths.get(files.get(1));
      try
      {
         long size = Files.size(in);
         long cap = Long.parseLong(System.getenv().getOrDefault("MAX_UPLOAD_MB", "50")) * ConverterServer.MB;
         if (size > cap)
         {
            err.println("This file is larger than " + cap / ConverterServer.MB + " MB. Split the schedule and convert the parts one after another.");
            return EXIT_TOO_LARGE;
         }
         Pipeline.Result result = new SchedulePipeline().convert(Files.readAllBytes(in), new Pipeline.Request(in.getFileName().toString(), output));
         Path absolute = out.toAbsolutePath();
         Path temp = Files.createTempFile(absolute.getParent(), ".convert-", ".tmp");
         try
         {
            Files.write(temp, result.body());
            Files.move(temp, absolute, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
         }
         finally
         {
            Files.deleteIfExists(temp);
         }
         return EXIT_OK;
      }
      catch (ConversionException ex)
      {
         err.println(ex.getMessage());
         return switch (ex.kind())
         {
            case UNSUPPORTED_FORMAT -> EXIT_UNSUPPORTED;
            case UNREADABLE, TIMED_OUT -> EXIT_UNREADABLE;
            case TOO_LARGE -> EXIT_TOO_LARGE;
         };
      }
      catch (IOException ex)
      {
         err.println("Could not read or write a file: " + ex.getMessage());
         return EXIT_IO;
      }
   }

   private static int usage(PrintStream err)
   {
      err.println("Usage: schedule-converter [serve]");
      err.println("       schedule-converter convert [--format=mspdi] <input file> <output file>");
      return EXIT_USAGE;
   }
}
