package com.cognecto.pmis.converter;

/** Turns the bytes of one uploaded file into the response body. The HTTP server and the CLI both run one. */
@FunctionalInterface
public interface Pipeline
{
   /** What to produce. */
   enum Output
   {
      /** ScheduleDocument JSON, the contract with the API. */
      SCHEDULE_DOCUMENT,
      /** MS Project XML of the first project, for debugging only. */
      MSPDI
   }

   record Request(String fileName, Output output)
   {
   }

   record Result(String contentType, byte[] body)
   {
   }

   Result convert(byte[] bytes, Request request) throws ConversionException;
}
