import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkDatabaseConnection, poolConfig } from "../src/db/client";

const fixtures = path.join(__dirname, "fixtures/tls");
const SSL_REQUEST_CODE = 80877103;

/** Fatal ErrorResponse message, so the client sees that it got through TLS to the server. */
function errorResponse(message: string): Buffer {
  const fields = Buffer.from(`SFATAL\0C28000\0M${message}\0\0`);
  const head = Buffer.alloc(5);
  head.write("E", 0);
  head.writeInt32BE(fields.length + 4, 1);
  return Buffer.concat([head, fields]);
}

/**
 * A minimal Postgres server that accepts the SSLRequest, completes TLS with a certificate for localhost signed by the
 * test CA, and then rejects the login. Enough to show which side of the TLS handshake a connection ends on.
 */
function startTlsServer(): Promise<net.Server> {
  const server = net.createServer((socket) => {
    socket.once("data", (data) => {
      if (data.length !== 8 || data.readInt32BE(4) !== SSL_REQUEST_CODE) return socket.destroy();
      socket.write("S");
      const secure = new tls.TLSSocket(socket, {
        isServer: true,
        key: fs.readFileSync(path.join(fixtures, "server.key")),
        cert: fs.readFileSync(path.join(fixtures, "server.crt")),
      });
      secure.on("error", () => secure.destroy());
      secure.once("data", () => secure.end(errorResponse("fake server: TLS verified")));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

describe("database TLS verification", () => {
  let server: net.Server;
  let port: number;
  beforeAll(async () => {
    server = await startTlsServer();
    port = (server.address() as net.AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const REMOTE_URL = "postgres://u:p@db.example.com:5432/app";

  /** Connects with the TLS settings of a remote database, to the fake server on localhost. */
  async function check(caFile: string) {
    const env = { DATABASE_CA_CERT: path.join(fixtures, caFile) };
    const remote = poolConfig(REMOTE_URL, env);
    const pool = new Pool({ ...remote, connectionString: `postgres://u:p@localhost:${port}/app` });
    try {
      return await checkDatabaseConnection(pool, REMOTE_URL, env).catch((e: Error) => e);
    } finally {
      await pool.end();
    }
  }

  it("connects through TLS when the server certificate is signed by the configured CA", async () => {
    expect(await check("test-ca.crt")).toMatchObject({ message: "fake server: TLS verified" });
  });

  it("refuses a server certificate not signed by the configured CA, with a clear error", async () => {
    const error = await check("other-ca.crt");
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain(`Database server certificate for localhost:${port} could not be verified against DATABASE_CA_CERT (${path.join(fixtures, "other-ca.crt")}) (unable to verify the first certificate`);
    // Node 25 adds a hint of its own after the reason, so only the start and the advice are fixed.
    expect(message).toMatch(/\)\. Set DATABASE_CA_CERT to the PEM file of the CA that signed it\.$/);
  });
});
