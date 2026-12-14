package com.cognecto.pmis.converter;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.util.logging.Level;
import java.util.logging.Logger;
import org.mpxj.mspdi.MSPDIWriter;

/** The real pipeline: read with MPXJ (allowlist first), then write ScheduleDocument JSON, or MSPDI for debugging. */
public final class SchedulePipeline implements Pipeline
{
   @Override public Result convert(byte[] bytes, Request request) throws ConversionException
   {
      ScheduleConverter.ReadSchedule read = m_converter.read(bytes);
      return switch (request.output())
      {
         case SCHEDULE_DOCUMENT -> new Result(JSON, json(read, request.fileName(), request));
         case MSPDI -> new Result(XML, mspdi(read));
      };
   }

   private byte[] json(ScheduleConverter.ReadSchedule read, String fileName, Request request) throws ConversionException
   {
      try
      {
         return MAPPER.writeValueAsBytes(m_mapper.map(read, fileName));
      }
      catch (JsonProcessingException | RuntimeException ex)
      {
         // MPXJ read the file but gave the mapper something it does not expect: a damaged file, or a mapper bug, so
         // the details go to the log.
         LOG.log(Level.WARNING, "Could not map " + read.format().key() + " file \"" + request.fileName() + "\"", ex);
         throw new ConversionException(ConversionException.Kind.UNREADABLE, "This schedule file could be opened but not converted. It may be damaged; save or export it again and upload it once more.", ex);
      }
   }

   private static byte[] mspdi(ScheduleConverter.ReadSchedule read) throws ConversionException
   {
      try
      {
         ByteArrayOutputStream out = new ByteArrayOutputStream();
         new MSPDIWriter().write(read.projects().get(0), out);
         return out.toByteArray();
      }
      catch (Exception ex)
      {
         throw new ConversionException(ConversionException.Kind.UNREADABLE, "This schedule could be read but not written as MS Project XML.", ex);
      }
   }

   private static final String JSON = "application/json; charset=utf-8";
   private static final String XML = "application/xml; charset=utf-8";
   private static final Logger LOG = Logger.getLogger(SchedulePipeline.class.getName());
   private static final ObjectMapper MAPPER = new ObjectMapper();

   private final ScheduleConverter m_converter = new ScheduleConverter();
   private final ScheduleDocumentMapper m_mapper = new ScheduleDocumentMapper();
}
