# syntax=docker/dockerfile:1
# Schedule converter (ADR 0025): MPXJ behind a small JDK HTTP server.
# Build:  docker build -t pmis-schedule-converter services/schedule-converter
# Run:    see the schedule-converter service in docker-compose.yml (read-only root, tmpfs /tmp, non-root, no capabilities).

# 1. Build the jar and its runtime libraries. Tests run outside the image (./mvnw test): they read the shared
#    JSON Schema and the customer sample from the repository, which are not in this build context.
FROM maven:3.9.16-eclipse-temurin-21-alpine AS build
WORKDIR /src
COPY pom.xml .
COPY src/main src/main
RUN --mount=type=cache,target=/root/.m2 mvn -q -B package -DskipTests

# 2. A Java runtime with only the modules the converter needs.
FROM eclipse-temurin:21-jdk-alpine AS runtime
RUN jlink \
      --add-modules java.base,java.desktop,java.logging,java.prefs,java.sql,java.xml,jdk.charsets,jdk.httpserver,jdk.unsupported \
      --strip-debug --no-man-pages --no-header-files --compress=zip-9 \
      --output /opt/jre

# 3. The image: Alpine (busybox wget answers the healthcheck), the runtime, the jar. Nothing is written at run time
#    except MPXJ's temporary copy of an MPP upload in /tmp, which compose mounts as tmpfs.
FROM alpine:3.22
RUN addgroup -S -g 10001 converter && adduser -S -D -H -u 10001 -G converter converter
COPY --from=runtime /opt/jre /opt/java
COPY --from=build /src/target/lib /app/lib
COPY --from=build /src/target/schedule-converter.jar /app/schedule-converter.jar
ENV PATH=/opt/java/bin:$PATH \
    PORT=9095 \
    JAVA_OPTS="-Xmx512m -XX:+ExitOnOutOfMemoryError -XX:+UseSerialGC -XX:-UsePerfData -Xss2m -Djava.io.tmpdir=/tmp -DsocksProxyHost=127.0.0.1 -DsocksProxyPort=9"
USER 10001:10001
EXPOSE 9095
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:9095/health || exit 1
ENTRYPOINT ["/bin/sh", "-c", "exec java $JAVA_OPTS -jar /app/schedule-converter.jar \"$@\"", "--"]
CMD ["serve"]
