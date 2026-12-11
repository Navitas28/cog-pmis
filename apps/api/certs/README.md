# Database CA certificates

`supabase-root-2021.crt` is the Supabase Root 2021 CA.
The API verifies the server certificate of every Supabase database against it (see `apps/api/src/db/client.ts`).

- Source: https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt (also downloadable from the Supabase dashboard, Database settings, SSL configuration).
- SHA-256 fingerprint: `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`.
- Valid until 26 April 2031.
  Replace it with Supabase's next root CA before then.

To use another managed Postgres, set `DATABASE_CA_CERT` to the absolute path of its CA certificate (PEM).
Without it, databases that are not Supabase are verified against the system trust store.
Only `localhost`, `127.0.0.1` and `::1` are reached without TLS.

TLS parameters in `DATABASE_URL` (`sslmode`, `sslrootcert` and the like) are refused, because `pg` would let them replace the verified settings.
The API and the database scripts check the connection at startup and stop with a clear message when the server certificate cannot be verified.

The API finds this directory by walking up from its own code, so a deployment must ship `apps/api/certs` next to `dist`.
