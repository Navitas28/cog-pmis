package com.cognecto.pmis.converter;

import java.io.ByteArrayInputStream;
import java.util.List;
import org.mpxj.ProjectFile;
import org.mpxj.reader.UniversalProjectReader;

/**
 * Reads a schedule file with MPXJ, but only when it is one of the allowlisted formats. The bytes are checked twice
 * before any reader runs: first by their opening bytes here, which keeps databases, archives and executables away from
 * MPXJ's own detection (it unpacks zip files and opens databases to look inside), then by the reader MPXJ picks.
 */
public final class ScheduleConverter
{
   /** The schedule read from one file: its format and every project in it. */
   public record ReadSchedule(SourceFormat format, List<ProjectFile> projects)
   {
   }

   @SuppressWarnings("try") // MPXJ's reader proxy declares close() throws Exception
   public ReadSchedule read(byte[] bytes) throws ConversionException
   {
      if (!Sniffer.looksAllowed(bytes))
      {
         throw unsupported();
      }

      UniversalProjectReader universal = new UniversalProjectReader();
      try (UniversalProjectReader.ProjectReaderProxy proxy = universal.getProjectReaderProxy(new ByteArrayInputStream(bytes)))
      {
         if (proxy == null)
         {
            throw unsupported();
         }
         SourceFormat format = SourceFormat.of(proxy.getProjectReader()).orElseThrow(ScheduleConverter::unsupported);
         List<ProjectFile> projects;
         try
         {
            projects = proxy.readAll();
         }
         catch (Exception | StackOverflowError ex)
         {
            throw unreadable(format, ex);
         }
         if (projects == null || projects.isEmpty())
         {
            throw unreadable(format, null);
         }
         return new ReadSchedule(format, projects);
      }
      catch (ConversionException ex)
      {
         throw ex;
      }
      catch (Exception ex)
      {
         throw new ConversionException(ConversionException.Kind.UNREADABLE, "This schedule file could not be read. It may be damaged; save it again from the planning tool and upload it once more.", ex);
      }
   }

   private static ConversionException unsupported()
   {
      return new ConversionException(ConversionException.Kind.UNSUPPORTED_FORMAT, "This file is not a schedule format we can read. Upload an MS Project file (.mpp, .xml or .mpx) or a Primavera P6 export (.xer or P6 XML).");
   }

   private static ConversionException unreadable(SourceFormat format, Throwable cause)
   {
      String what = switch (format)
      {
         case MPP -> "This MS Project file";
         case MPX -> "This MPX file";
         case MSPDI -> "This MS Project XML file";
         case XER -> "This Primavera P6 XER file";
         case PMXML -> "This Primavera P6 XML file";
      };
      return new ConversionException(ConversionException.Kind.UNREADABLE, what + " could not be read. It may be damaged or incomplete; save or export it again and upload it once more.", cause);
   }
}
