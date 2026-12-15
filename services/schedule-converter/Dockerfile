# syntax=docker/dockerfile:1
# Schedule converter (ADR 0025): MPXJ behind a small JDK HTTP server.
# Build:  docker build -t pmis-schedule-converter services/schedule-converter
#         (the build context is this folder only, as Railway's root directory; nothing outside it is referenced)
# Run:    see the schedule-converter service in docker-compose.yml (read-only root, tmpfs /tmp, non-root, no capabilities).
#         Elsewhere: docker run --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 768m ...
# Every base image is pinned by tag for reading and by index digest (multi-arch) for reproducibility.

# 1. Build the jar and its runtime libraries. Tests run outside the image (./mvnw test): they read the shared
#    JSON Schema and the customer sample from the repository, which are not in this build context.
FROM maven:3.9.16-eclipse-temurin-21-alpine@sha256:308cba8b638ed7e4658cea3f8399066219466211c805f6d5728c3c9c7614661b AS build
WORKDIR /src
COPY pom.xml .
# Dependencies in their own layer, rebuilt only when pom.xml changes, on any builder (no cache mount, which on Railway
# would have to name one service id). `package` stays online: go-offline can miss a plugin dependency resolved late.
RUN mvn -B -q dependency:go-offline
COPY src/main src/main
RUN mvn -B -q package -DskipTests

# 2. A Java runtime with only the modules the converter needs.
FROM eclipse-temurin:21.0.13.1_2-jdk-alpine@sha256:c07bb82e004a166b5d3d63b84ad70e2e822f228505e2e0c0b8dfdc2890d22f13 AS runtime
RUN jlink \
      --add-modules java.base,java.desktop,java.logging,java.prefs,java.sql,java.xml,jdk.charsets,jdk.httpserver,jdk.unsupported \
      --strip-debug --no-man-pages --no-header-files --compress=zip-9 \
      --output /opt/jre

# 3. The image: Alpine (busybox wget answers the healthcheck), the runtime, the jar. Nothing is written at run time
#    except MPXJ's temporary copy of an MPP upload in /tmp, which compose mounts as tmpfs. The Alpine minor matches
#    the one the Temurin image (and so the jlink runtime) is built on.
FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf
RUN addgroup -S -g 10001 converter && adduser -S -D -H -u 10001 -G converter converter
COPY --from=runtime /opt/jre /opt/java
COPY --from=build /src/target/lib /app/lib
COPY --from=build /src/target/schedule-converter.jar /app/schedule-converter.jar
# HOST stays IPv4 by default: binding :: fails on hosts with IPv6 disabled. Railway sets HOST=:: as a variable.
ENV PATH=/opt/java/bin:$PATH \
    HOST=0.0.0.0 \
    PORT=9095 \
    JAVA_OPTS="-Xmx512m -XX:+ExitOnOutOfMemoryError -XX:+UseSerialGC -XX:-UsePerfData -Xss2m -Djava.io.tmpdir=/tmp -DsocksProxyHost=127.0.0.1 -DsocksProxyPort=9"
USER 10001:10001
EXPOSE 9095
# Shell form, so the check follows a PORT the platform sets.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/health" || exit 1
# exec: the JVM is PID 1 and gets SIGTERM directly; it starts no children, so it needs no init.
ENTRYPOINT ["/bin/sh", "-c", "exec java $JAVA_OPTS -jar /app/schedule-converter.jar \"$@\"", "--"]
CMD ["serve"]
# Last, so a new commit changes only the image metadata. Railway passes RAILWAY_GIT_COMMIT_SHA when it is declared.
ARG RAILWAY_GIT_COMMIT_SHA
ARG GIT_SHA=${RAILWAY_GIT_COMMIT_SHA:-unknown}
LABEL org.opencontainers.image.title="cognecto-pmis-schedule-converter" \
      org.opencontainers.image.description="Cognecto PMIS schedule converter: MPP, MPX, MSPDI, XER and PMXML to ScheduleDocument JSON" \
      org.opencontainers.image.source="https://github.com/Navitas28/cog-pmis" \
      org.opencontainers.image.revision="${GIT_SHA}"
