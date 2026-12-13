package com.cognecto.pmis.converter;

import java.nio.charset.StandardCharsets;

/**
 * The first gate of the format allowlist: a file may reach MPXJ only when its opening bytes are an OLE compound
 * document (MPP), an XER header, an MPX header or XML (MSPDI or PMXML). A byte order mark is allowed in front of
 * the text formats.
 */
final class Sniffer
{
   private Sniffer()
   {
   }

   static boolean looksAllowed(byte[] bytes)
   {
      if (startsWith(bytes, 0, OLE))
      {
         return true;
      }
      int start = bomLength(bytes);
      if (start == UTF16_BOM_LENGTH)
      {
         return true; // UTF-16 XML; MPXJ decodes it and picks the reader, which is then checked.
      }
      if (startsWith(bytes, start, ERMHDR) || startsWith(bytes, start, MPX))
      {
         return true;
      }
      int i = start;
      while (i < bytes.length && Character.isWhitespace(bytes[i]))
      {
         i++;
      }
      return i < bytes.length && bytes[i] == '<';
   }

   private static int bomLength(byte[] bytes)
   {
      if (startsWith(bytes, 0, UTF8_BOM))
      {
         return UTF8_BOM.length;
      }
      if (startsWith(bytes, 0, new byte[] { (byte) 0xFE, (byte) 0xFF }) || startsWith(bytes, 0, new byte[] { (byte) 0xFF, (byte) 0xFE }))
      {
         return UTF16_BOM_LENGTH;
      }
      return 0;
   }

   private static boolean startsWith(byte[] bytes, int offset, byte[] prefix)
   {
      if (bytes.length < offset + prefix.length)
      {
         return false;
      }
      for (int i = 0; i < prefix.length; i++)
      {
         if (bytes[offset + i] != prefix[i])
         {
            return false;
         }
      }
      return true;
   }

   private static final byte[] OLE = { (byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1 };
   private static final byte[] UTF8_BOM = { (byte) 0xEF, (byte) 0xBB, (byte) 0xBF };
   private static final int UTF16_BOM_LENGTH = 2;
   private static final byte[] ERMHDR = "ERMHDR".getBytes(StandardCharsets.US_ASCII);
   private static final byte[] MPX = "MPX".getBytes(StandardCharsets.US_ASCII);
}
