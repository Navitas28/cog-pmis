package com.cognecto.pmis.converter;

import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/** Versions of the converter and of MPXJ, from the build. */
final class Versions
{
   private Versions()
   {
   }

   static String converter()
   {
      return PROPERTIES.getProperty("converter.version", "dev");
   }

   static String mpxj()
   {
      return PROPERTIES.getProperty("mpxj.version", "unknown");
   }

   private static Properties load()
   {
      Properties properties = new Properties();
      try (InputStream in = Versions.class.getResourceAsStream("/schedule-converter.properties"))
      {
         if (in != null)
         {
            properties.load(in);
         }
      }
      catch (IOException ex)
      {
         // Versions are informative only.
      }
      return properties;
   }

   private static final Properties PROPERTIES = load();
}
