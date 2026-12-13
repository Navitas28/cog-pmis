package com.cognecto.pmis.converter;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The converter over HTTP, on the JDK's own server (ADR 0025). Stateless: the upload stays in memory and is never
 * stored. {@code POST /convert} runs the pipeline, {@code GET /health} answers the container healthcheck.
 *
 * <p>Limits that keep a hostile file from hurting more than this process: an upload cap and an output cap, at most
 * {@code maxConcurrent} conversions at a time (others wait {@code queueWait}, then get 503), and a wall-clock timeout.
 * A conversion that keeps running after its timeout and a grace period holds its slot until the process is halted,
 * so the container's restart policy brings back a clean one.
 */
public final class ConverterServer
{
   /** Settings, read from the environment by {@link #fromEnvironment()}. */
   public record Config(String host, int port, long maxUploadBytes, long maxOutputBytes, Duration timeout, Duration grace, int maxConcurrent, Duration queueWait, Runnable halt)
   {
      public static Config fromEnvironment()
      {
         Map<String, String> env = System.getenv();
         return new Config(
            env.getOrDefault("HOST", "0.0.0.0"),
            Integer.parseInt(env.getOrDefault("PORT", "9095")),
            Long.parseLong(env.getOrDefault("MAX_UPLOAD_MB", "50")) * MB,
            Long.parseLong(env.getOrDefault("MAX_OUTPUT_MB", "200")) * MB,
            Duration.ofSeconds(Long.parseLong(env.getOrDefault("TIMEOUT_SECONDS", "60"))),
            Duration.ofSeconds(Long.parseLong(env.getOrDefault("GRACE_SECONDS", "10"))),
            Integer.parseInt(env.getOrDefault("MAX_CONCURRENT", "2")),
            Duration.ofSeconds(Long.parseLong(env.getOrDefault("QUEUE_WAIT_SECONDS", "30"))),
            () -> Runtime.getRuntime().halt(HALT_EXIT_CODE));
      }

      /** Production limits on a free local port, with a halt that fails the test instead of stopping the JVM. */
      public static Config forTests()
      {
         return new Config("127.0.0.1", 0, 50 * MB, 200 * MB, Duration.ofSeconds(60), Duration.ofSeconds(10), 2, Duration.ofSeconds(30), () -> {
            throw new AssertionError("halt");
         });
      }

      public Config withMaxUploadBytes(long value)
      {
         return new Config(host, port, value, maxOutputBytes, timeout, grace, maxConcurrent, queueWait, halt);
      }

      public Config withMaxOutputBytes(long value)
      {
         return new Config(host, port, maxUploadBytes, value, timeout, grace, maxConcurrent, queueWait, halt);
      }

      public Config withTimeout(Duration value)
      {
         return new Config(host, port, maxUploadBytes, maxOutputBytes, value, grace, maxConcurrent, queueWait, halt);
      }

      public Config withGrace(Duration value)
      {
         return new Config(host, port, maxUploadBytes, maxOutputBytes, timeout, value, maxConcurrent, queueWait, halt);
      }

      public Config withQueueWait(Duration value)
      {
         return new Config(host, port, maxUploadBytes, maxOutputBytes, timeout, grace, maxConcurrent, value, halt);
      }

      public Config withHalt(Runnable value)
      {
         return new Config(host, port, maxUploadBytes, maxOutputBytes, timeout, grace, maxConcurrent, queueWait, value);
      }
   }

   public static ConverterServer start(Config config, Pipeline pipeline) throws IOException
   {
      return new ConverterServer(config, pipeline);
   }

   private ConverterServer(Config config, Pipeline pipeline) throws IOException
   {
      m_config = config;
      m_pipeline = pipeline;
      m_slots = new Semaphore(config.maxConcurrent(), true);
      m_server = HttpServer.create(new InetSocketAddress(config.host(), config.port()), 0);
      // Enough request threads to answer health checks and "busy" while every conversion slot is taken.
      m_server.setExecutor(Executors.newFixedThreadPool(config.maxConcurrent() + 6, daemon("http")));
      m_server.createContext("/", this::handle);
      m_server.start();
   }

   public int port()
   {
      return m_server.getAddress().getPort();
   }

   public void stop()
   {
      m_server.stop(0);
      ((ExecutorService) m_server.getExecutor()).shutdownNow();
      m_workers.shutdownNow();
      m_watchdog.shutdownNow();
   }

   private void handle(HttpExchange exchange) throws IOException
   {
      try (exchange)
      {
         String path = exchange.getRequestURI().getPath();
         String method = exchange.getRequestMethod();
         if (path.equals("/health"))
         {
            if (!method.equals("GET") && !method.equals("HEAD"))
            {
               methodNotAllowed(exchange, "GET");
               return;
            }
            send(exchange, 200, JSON, "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8));
            return;
         }
         if (path.equals("/convert"))
         {
            if (!method.equals("POST"))
            {
               methodNotAllowed(exchange, "POST");
               return;
            }
            convert(exchange);
            return;
         }
         error(exchange, 404, "not_found", "There is nothing at " + path + ". Use POST /convert or GET /health.");
      }
      catch (IOException ex)
      {
         LOG.log(Level.FINE, "Client went away", ex);
      }
   }

   private void convert(HttpExchange exchange) throws IOException
   {
      Map<String, String> query = query(exchange.getRequestURI().getRawQuery());
      Pipeline.Output output;
      String format = query.getOrDefault("format", "json");
      switch (format)
      {
         case "json" -> output = Pipeline.Output.SCHEDULE_DOCUMENT;
         case "mspdi" -> output = Pipeline.Output.MSPDI;
         default ->
         {
            error(exchange, 400, "bad_request", "Unknown output format \"" + format + "\". Leave it out for ScheduleDocument JSON, or use format=mspdi.");
            return;
         }
      }
      String fileName = query.get("fileName");
      if (fileName == null)
      {
         fileName = exchange.getRequestHeaders().getFirst("X-File-Name");
      }
      if (fileName == null || fileName.isBlank())
      {
         fileName = "schedule";
      }

      String length = exchange.getRequestHeaders().getFirst("Content-Length");
      if (length != null && parseLong(length) > m_config.maxUploadBytes())
      {
         tooLarge(exchange);
         return;
      }
      byte[] bytes = readCapped(exchange.getRequestBody(), m_config.maxUploadBytes());
      if (bytes == null)
      {
         tooLarge(exchange);
         return;
      }
      if (bytes.length == 0)
      {
         error(exchange, 400, "empty_file", "No file was sent. Send the schedule file as the request body.");
         return;
      }

      boolean acquired;
      try
      {
         acquired = m_slots.tryAcquire(m_config.queueWait().toMillis(), TimeUnit.MILLISECONDS);
      }
      catch (InterruptedException ex)
      {
         Thread.currentThread().interrupt();
         return;
      }
      if (!acquired)
      {
         exchange.getResponseHeaders().set("Retry-After", "10");
         error(exchange, 503, "busy", "The converter is busy with other files. Try again in a moment.");
         return;
      }

      Pipeline.Request request = new Pipeline.Request(fileName, output);
      AtomicBoolean finished = new AtomicBoolean();
      Future<Pipeline.Result> future;
      try
      {
         future = m_workers.submit(() -> {
            try
            {
               return m_pipeline.convert(bytes, request);
            }
            finally
            {
               finished.set(true);
               m_slots.release(); // only when the conversion really ends, so a runaway one keeps its slot
            }
         });
      }
      catch (RuntimeException ex)
      {
         m_slots.release();
         throw ex;
      }

      Pipeline.Result result;
      try
      {
         result = future.get(m_config.timeout().toMillis(), TimeUnit.MILLISECONDS);
      }
      catch (TimeoutException ex)
      {
         future.cancel(true);
         m_watchdog.schedule(() -> {
            if (!finished.get())
            {
               LOG.severe("A conversion kept running after its timeout; stopping the process so it restarts clean.");
               m_config.halt().run();
            }
         }, m_config.grace().toMillis(), TimeUnit.MILLISECONDS);
         error(exchange, 422, "timed_out", "This schedule file took too long to convert. Save it again from the planning tool, or split it, and upload it once more.");
         return;
      }
      catch (ExecutionException ex)
      {
         if (ex.getCause() instanceof ConversionException conversion)
         {
            conversionError(exchange, conversion);
            return;
         }
         LOG.log(Level.SEVERE, "Conversion failed unexpectedly", ex.getCause());
         error(exchange, 500, "internal_error", "The converter failed on this file. Try again; if it keeps failing, send the file to support.");
         return;
      }
      catch (InterruptedException ex)
      {
         Thread.currentThread().interrupt();
         future.cancel(true);
         return;
      }

      if (result.body().length > m_config.maxOutputBytes())
      {
         error(exchange, 413, "too_large", "This schedule is too large to convert in one go. Split the file and upload the parts one after another.");
         return;
      }
      send(exchange, 200, result.contentType(), result.body());
   }

   private void conversionError(HttpExchange exchange, ConversionException ex) throws IOException
   {
      switch (ex.kind())
      {
         case UNSUPPORTED_FORMAT -> error(exchange, 415, "unsupported_format", ex.getMessage());
         case UNREADABLE -> error(exchange, 422, "unreadable_file", ex.getMessage());
         case TIMED_OUT -> error(exchange, 422, "timed_out", ex.getMessage());
         case TOO_LARGE -> error(exchange, 413, "too_large", ex.getMessage());
      }
   }

   private void tooLarge(HttpExchange exchange) throws IOException
   {
      long mb = Math.max(1, m_config.maxUploadBytes() / MB);
      String limit = m_config.maxUploadBytes() >= MB ? mb + " MB" : m_config.maxUploadBytes() + " bytes";
      // Do not wait for the rest of a large body.
      exchange.getResponseHeaders().set("Connection", "close");
      error(exchange, 413, "too_large", "This file is larger than " + limit + ". Split the schedule and upload the parts one after another.");
   }

   private static void methodNotAllowed(HttpExchange exchange, String allow) throws IOException
   {
      exchange.getResponseHeaders().set("Allow", allow);
      error(exchange, 405, "method_not_allowed", "Use " + allow + " here.");
   }

   private static void error(HttpExchange exchange, int status, String code, String message) throws IOException
   {
      send(exchange, status, JSON, ("{\"error\":" + Json.quote(code) + ",\"message\":" + Json.quote(message) + "}").getBytes(StandardCharsets.UTF_8));
   }

   private static void send(HttpExchange exchange, int status, String contentType, byte[] body) throws IOException
   {
      exchange.getResponseHeaders().set("Content-Type", contentType);
      exchange.getResponseHeaders().set("Cache-Control", "no-store");
      boolean head = exchange.getRequestMethod().equals("HEAD");
      exchange.sendResponseHeaders(status, head ? -1 : body.length == 0 ? -1 : body.length);
      if (!head && body.length > 0)
      {
         try (OutputStream out = exchange.getResponseBody())
         {
            out.write(body);
         }
      }
   }

   /** The body, or null when it is longer than the cap. */
   private static byte[] readCapped(InputStream in, long cap) throws IOException
   {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buffer = new byte[64 * 1024];
      long total = 0;
      int n;
      while ((n = in.read(buffer)) != -1)
      {
         total += n;
         if (total > cap)
         {
            return null;
         }
         out.write(buffer, 0, n);
      }
      return out.toByteArray();
   }

   private static Map<String, String> query(String raw)
   {
      Map<String, String> result = new HashMap<>();
      if (raw == null || raw.isEmpty())
      {
         return result;
      }
      for (String pair : raw.split("&"))
      {
         int eq = pair.indexOf('=');
         String key = URLDecoder.decode(eq < 0 ? pair : pair.substring(0, eq), StandardCharsets.UTF_8);
         String value = eq < 0 ? "" : URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
         result.putIfAbsent(key, value);
      }
      return result;
   }

   private static long parseLong(String value)
   {
      try
      {
         return Long.parseLong(value.trim());
      }
      catch (NumberFormatException ex)
      {
         return -1;
      }
   }

   private static java.util.concurrent.ThreadFactory daemon(String name)
   {
      return runnable -> {
         Thread thread = new Thread(runnable, "converter-" + name);
         thread.setDaemon(true);
         return thread;
      };
   }

   static final long MB = 1024L * 1024L;
   /** Exit code when a runaway conversion stops the process. */
   static final int HALT_EXIT_CODE = 70;
   private static final String JSON = "application/json; charset=utf-8";
   private static final Logger LOG = Logger.getLogger(ConverterServer.class.getName());

   private final Config m_config;
   private final Pipeline m_pipeline;
   private final Semaphore m_slots;
   private final HttpServer m_server;
   private final ExecutorService m_workers = Executors.newCachedThreadPool(daemon("worker"));
   private final ScheduledExecutorService m_watchdog = Executors.newSingleThreadScheduledExecutor(daemon("watchdog"));
}
