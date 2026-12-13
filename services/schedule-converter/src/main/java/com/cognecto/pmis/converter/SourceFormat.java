package com.cognecto.pmis.converter;

import java.util.Optional;
import org.mpxj.mpp.MPPReader;
import org.mpxj.mpx.MPXReader;
import org.mpxj.mspdi.MSPDIReader;
import org.mpxj.primavera.PrimaveraPMFileReader;
import org.mpxj.primavera.PrimaveraXERFileReader;
import org.mpxj.reader.ProjectReader;

/**
 * The format allowlist (ADR 0025): the only MPXJ readers the converter runs. Asta, Phoenix and the database or
 * zip based readers stay out.
 */
public enum SourceFormat
{
   MPP("mpp", MPPReader.class),
   MPX("mpx", MPXReader.class),
   MSPDI("mspdi", MSPDIReader.class),
   XER("xer", PrimaveraXERFileReader.class),
   PMXML("pmxml", PrimaveraPMFileReader.class);

   SourceFormat(String key, Class<? extends ProjectReader> reader)
   {
      m_key = key;
      m_reader = reader;
   }

   /** The key written to the schedule document's source format. */
   public String key()
   {
      return m_key;
   }

   /** The allowlisted format MPXJ chose this reader for, if any. */
   public static Optional<SourceFormat> of(ProjectReader reader)
   {
      for (SourceFormat format : values())
      {
         if (format.m_reader == reader.getClass())
         {
            return Optional.of(format);
         }
      }
      return Optional.empty();
   }

   private final String m_key;
   private final Class<? extends ProjectReader> m_reader;
}
