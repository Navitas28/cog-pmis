package com.cognecto.pmis.converter;

/**
 * A file the converter will not or cannot convert. The message is written for people: the API shows it to the user
 * as it is.
 */
public final class ConversionException extends Exception
{
   /** Why the file was refused; the HTTP layer maps each kind to a status code. */
   public enum Kind
   {
      /** Not one of the allowlisted schedule formats (HTTP 415). */
      UNSUPPORTED_FORMAT,
      /** An allowlisted format, but the file is damaged or MPXJ cannot read it (HTTP 422). */
      UNREADABLE,
      /** The file is larger than the upload cap, or its converted document larger than the output cap (HTTP 413). */
      TOO_LARGE,
      /** The conversion took longer than the time allowed (HTTP 422). */
      TIMED_OUT
   }

   public ConversionException(Kind kind, String message)
   {
      this(kind, message, null);
   }

   public ConversionException(Kind kind, String message, Throwable cause)
   {
      super(message, cause);
      m_kind = kind;
   }

   public Kind kind()
   {
      return m_kind;
   }

   private final Kind m_kind;
}
