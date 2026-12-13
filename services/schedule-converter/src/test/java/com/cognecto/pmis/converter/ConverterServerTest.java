package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class ConverterServerTest
{
   private ConverterServer server;
   private final HttpClient http = HttpClient.newHttpClient();

   @AfterEach void stop()
   {
      if (server != null)
      {
         server.stop();
      }
   }

   private URI start(ConverterServer.Config config, Pipeline pipeline) throws Exception
   {
      server = ConverterServer.start(config, pipeline);
      return URI.create("http://127.0.0.1:" + server.port());
   }

   @Test void healthSaysOk() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new AssertionError(); });
      HttpResponse<String> res = http.send(HttpRequest.newBuilder(base.resolve("/health")).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(200, res.statusCode());
      assertTrue(res.headers().firstValue("content-type").orElse("").startsWith("application/json"));
      assertTrue(res.body().contains("\"status\":\"ok\""), res.body());
   }

   private HttpResponse<String> post(URI base, String path, byte[] body) throws Exception
   {
      return http.send(HttpRequest.newBuilder(base.resolve(path)).header("Content-Type", "application/octet-stream").POST(HttpRequest.BodyPublishers.ofByteArray(body)).build(), HttpResponse.BodyHandlers.ofString());
   }

   private static final byte[] FILE = "a schedule".getBytes(StandardCharsets.UTF_8);

   @Test void convertReturnsThePipelineDocumentWithTheFileNameFromTheQuery() throws Exception
   {
      AtomicReference<Pipeline.Request> seen = new AtomicReference<>();
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> {
         seen.set(request);
         return new Pipeline.Result("application/json; charset=utf-8", ("{\"bytes\":" + bytes.length + "}").getBytes(StandardCharsets.UTF_8));
      });
      HttpResponse<String> res = post(base, "/convert?fileName=Plan%20A.mpp", FILE);
      assertEquals(200, res.statusCode());
      assertEquals("application/json; charset=utf-8", res.headers().firstValue("content-type").orElse(""));
      assertEquals("{\"bytes\":10}", res.body());
      assertEquals("Plan A.mpp", seen.get().fileName());
      assertEquals(Pipeline.Output.SCHEDULE_DOCUMENT, seen.get().output());
   }

   @Test void convertTakesTheFileNameFromAHeaderAndMspdiOnRequest() throws Exception
   {
      AtomicReference<Pipeline.Request> seen = new AtomicReference<>();
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> {
         seen.set(request);
         return new Pipeline.Result("application/xml; charset=utf-8", "<Project/>".getBytes(StandardCharsets.UTF_8));
      });
      HttpResponse<String> res = http.send(HttpRequest.newBuilder(base.resolve("/convert?format=mspdi")).header("X-File-Name", "plan.xer").POST(HttpRequest.BodyPublishers.ofByteArray(FILE)).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(200, res.statusCode());
      assertEquals("plan.xer", seen.get().fileName());
      assertEquals(Pipeline.Output.MSPDI, seen.get().output());
   }

   @Test void anUnknownOutputFormatIsABadRequest() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new AssertionError(); });
      HttpResponse<String> res = post(base, "/convert?format=pdf", FILE);
      assertEquals(400, res.statusCode());
      assertError(res, "bad_request");
   }

   @Test void anEmptyUploadIsABadRequest() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new AssertionError(); });
      HttpResponse<String> res = post(base, "/convert", new byte[0]);
      assertEquals(400, res.statusCode());
      assertError(res, "empty_file");
   }

   @Test void unsupportedFormatIs415WithAMessageForPeople() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new ConversionException(ConversionException.Kind.UNSUPPORTED_FORMAT, "Not a schedule."); });
      HttpResponse<String> res = post(base, "/convert", FILE);
      assertEquals(415, res.statusCode());
      assertError(res, "unsupported_format");
      assertTrue(res.body().contains("\"message\":\"Not a schedule.\""), res.body());
   }

   @Test void unreadableFileIs422() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new ConversionException(ConversionException.Kind.UNREADABLE, "Damaged."); });
      HttpResponse<String> res = post(base, "/convert", FILE);
      assertEquals(422, res.statusCode());
      assertError(res, "unreadable_file");
   }

   @Test void anUploadOverTheCapIs413WithoutRunningTheConversion() throws Exception
   {
      AtomicBoolean ran = new AtomicBoolean();
      URI base = start(ConverterServer.Config.forTests().withMaxUploadBytes(100), (bytes, request) -> { ran.set(true); return null; });
      HttpResponse<String> res = post(base, "/convert", new byte[101]);
      assertEquals(413, res.statusCode());
      assertError(res, "too_large");
      assertFalse(ran.get());
   }

   @Test void aChunkedUploadOverTheCapIs413() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests().withMaxUploadBytes(100), (bytes, request) -> { throw new AssertionError(); });
      HttpRequest request = HttpRequest.newBuilder(base.resolve("/convert")).POST(HttpRequest.BodyPublishers.ofInputStream(() -> new java.io.ByteArrayInputStream(new byte[5000]))).build();
      HttpResponse<String> res = http.send(request, HttpResponse.BodyHandlers.ofString());
      assertEquals(413, res.statusCode());
   }

   @Test void anOutputOverTheCapIs413() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests().withMaxOutputBytes(10), (bytes, request) -> new Pipeline.Result("application/json", new byte[11]));
      HttpResponse<String> res = post(base, "/convert", FILE);
      assertEquals(413, res.statusCode());
      assertError(res, "too_large");
   }

   @Test void aConversionOverTheTimeLimitIs422AndARunawayConversionStopsTheProcess() throws Exception
   {
      CountDownLatch halted = new CountDownLatch(1);
      ConverterServer.Config config = ConverterServer.Config.forTests().withTimeout(Duration.ofMillis(200)).withGrace(Duration.ofMillis(200)).withHalt(halted::countDown);
      URI base = start(config, (bytes, request) -> {
         while (true)
         {
            Thread.onSpinWait(); // ignores interrupts, like a reader stuck in a loop
         }
      });
      HttpResponse<String> res = post(base, "/convert", FILE);
      assertEquals(422, res.statusCode());
      assertError(res, "timed_out");
      assertTrue(halted.await(5, TimeUnit.SECONDS), "a conversion that ignores the timeout stops the process so the restart policy brings back a clean one");
   }

   @Test void aConversionThatStopsWhenInterruptedDoesNotStopTheProcess() throws Exception
   {
      CountDownLatch halted = new CountDownLatch(1);
      ConverterServer.Config config = ConverterServer.Config.forTests().withTimeout(Duration.ofMillis(200)).withGrace(Duration.ofMillis(300)).withHalt(halted::countDown);
      URI base = start(config, (bytes, request) -> {
         try
         {
            Thread.sleep(60_000);
         }
         catch (InterruptedException ex)
         {
            Thread.currentThread().interrupt();
         }
         throw new ConversionException(ConversionException.Kind.UNREADABLE, "stopped");
      });
      assertEquals(422, post(base, "/convert", FILE).statusCode());
      assertFalse(halted.await(800, TimeUnit.MILLISECONDS));
   }

   @Test void atMostTwoConversionsRunAtOnceAndTheThirdIsToldToRetry() throws Exception
   {
      CountDownLatch running = new CountDownLatch(2);
      CountDownLatch release = new CountDownLatch(1);
      ConverterServer.Config config = ConverterServer.Config.forTests().withQueueWait(Duration.ofMillis(300));
      URI base = start(config, (bytes, request) -> {
         running.countDown();
         try
         {
            release.await();
         }
         catch (InterruptedException ex)
         {
            Thread.currentThread().interrupt();
         }
         return new Pipeline.Result("application/json", "{}".getBytes(StandardCharsets.UTF_8));
      });
      CompletableFuture<HttpResponse<String>> first = http.sendAsync(HttpRequest.newBuilder(base.resolve("/convert")).POST(HttpRequest.BodyPublishers.ofByteArray(FILE)).build(), HttpResponse.BodyHandlers.ofString());
      CompletableFuture<HttpResponse<String>> second = http.sendAsync(HttpRequest.newBuilder(base.resolve("/convert")).POST(HttpRequest.BodyPublishers.ofByteArray(FILE)).build(), HttpResponse.BodyHandlers.ofString());
      assertTrue(running.await(5, TimeUnit.SECONDS));
      HttpResponse<String> third = post(base, "/convert", FILE);
      assertEquals(503, third.statusCode());
      assertError(third, "busy");
      assertTrue(third.headers().firstValue("retry-after").isPresent());
      release.countDown();
      assertEquals(200, first.get(5, TimeUnit.SECONDS).statusCode());
      assertEquals(200, second.get(5, TimeUnit.SECONDS).statusCode());
   }

   @Test void unknownPathsAre404AndWrongMethods405() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new AssertionError(); });
      HttpResponse<String> missing = http.send(HttpRequest.newBuilder(base.resolve("/nothing")).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(404, missing.statusCode());
      assertError(missing, "not_found");
      HttpResponse<String> get = http.send(HttpRequest.newBuilder(base.resolve("/convert")).build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(405, get.statusCode());
      assertEquals("POST", get.headers().firstValue("allow").orElse(""));
   }

   @Test void anUnexpectedFailureIs500WithoutInternals() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), (bytes, request) -> { throw new IllegalStateException("secret internals"); });
      HttpResponse<String> res = post(base, "/convert", FILE);
      assertEquals(500, res.statusCode());
      assertError(res, "internal_error");
      assertFalse(res.body().contains("secret internals"));
   }

   @Test void theRealPipelineConvertsAP6FileAndRefusesOthersOverHttp() throws Exception
   {
      URI base = start(ConverterServer.Config.forTests(), new SchedulePipeline());
      HttpResponse<String> ok = post(base, "/convert?fileName=p6-sample.xer", Samples.resource("p6/p6-sample.xer"));
      assertEquals(200, ok.statusCode());
      com.fasterxml.jackson.databind.JsonNode doc = Contract.assertValid(ok.body().getBytes(StandardCharsets.UTF_8));
      assertEquals("p6-sample.xer", doc.at("/source/fileName").asText());

      HttpResponse<String> text = post(base, "/convert?fileName=notes.txt", "not a schedule\n".repeat(100).getBytes(StandardCharsets.UTF_8));
      assertEquals(415, text.statusCode());
      assertError(text, "unsupported_format");

      byte[] mpp = java.util.Arrays.copyOf(new byte[] { (byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1 }, 4096);
      HttpResponse<String> broken = post(base, "/convert?fileName=broken.mpp", mpp);
      assertTrue(broken.statusCode() == 415 || broken.statusCode() == 422, broken.statusCode() + " " + broken.body());

      HttpResponse<String> xml = post(base, "/convert?format=mspdi", Samples.resource("p6/p6-sample.xer"));
      assertEquals(200, xml.statusCode());
      assertTrue(xml.body().contains("<Project"), "MS Project XML for debugging");
   }

   private static void assertError(HttpResponse<String> res, String code)
   {
      assertTrue(res.headers().firstValue("content-type").orElse("").startsWith("application/json"), "error bodies are JSON");
      assertTrue(res.body().contains("\"error\":\"" + code + "\""), res.body());
      assertTrue(res.body().contains("\"message\":\""), res.body());
   }
}
