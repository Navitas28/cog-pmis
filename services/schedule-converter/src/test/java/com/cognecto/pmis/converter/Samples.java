package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/** Test files: the committed ones under test resources, and the customer sample kept out of git. */
final class Samples
{
   private Samples()
   {
   }

   /**
    * {@code docs/samples/project.mpp}, a real customer file that is gitignored. Found from the system property
    * {@code sample.mpp}, else under the repository root; the test is skipped when the file is absent.
    */
   static byte[] projectMpp()
   {
      Path path = projectMppPath();
      assumeTrue(path != null, "docs/samples/project.mpp is not present (customer file, kept out of git): copy it into docs/samples to run this test");
      return read(path);
   }

   static Path projectMppPath()
   {
      String property = System.getProperty("sample.mpp");
      if (property != null)
      {
         Path path = Paths.get(property);
         return Files.isRegularFile(path) ? path : null;
      }
      for (Path dir = Paths.get("").toAbsolutePath(); dir != null; dir = dir.getParent())
      {
         Path candidate = dir.resolve("docs/samples/project.mpp");
         if (Files.isRegularFile(candidate))
         {
            return candidate;
         }
      }
      return null;
   }

   /** A committed test resource. */
   static byte[] resource(String name)
   {
      try (InputStream in = Samples.class.getResourceAsStream("/" + name))
      {
         if (in == null)
         {
            throw new IllegalArgumentException("No test resource " + name);
         }
         return in.readAllBytes();
      }
      catch (IOException ex)
      {
         throw new UncheckedIOException(ex);
      }
   }

   static byte[] read(Path path)
   {
      try
      {
         return Files.readAllBytes(path);
      }
      catch (IOException ex)
      {
         throw new UncheckedIOException(ex);
      }
   }
}
