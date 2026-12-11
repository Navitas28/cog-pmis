# Test TLS certificates

Test-only certificates for `apps/api/test/database-tls.test.ts`.
`server.key` is a throwaway key for a fake local server and protects nothing.

- `test-ca.crt` signs `server.crt` (for `localhost` and `127.0.0.1`).
- `other-ca.crt` is an unrelated CA, used to prove that a wrong CA is refused.

Regenerate them from this directory with:

```sh
openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/test-ca.key -out test-ca.crt -days 36500 -subj "/CN=PMIS Test CA"
openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/other-ca.key -out other-ca.crt -days 36500 -subj "/CN=PMIS Other CA"
openssl req -newkey rsa:2048 -nodes -keyout server.key -out /tmp/server.csr -subj "/CN=localhost"
printf "subjectAltName=DNS:localhost,IP:127.0.0.1\n" > /tmp/server.ext
openssl x509 -req -in /tmp/server.csr -CA test-ca.crt -CAkey /tmp/test-ca.key -CAcreateserial -CAserial /tmp/test-ca.srl -out server.crt -days 36500 -extfile /tmp/server.ext
```
