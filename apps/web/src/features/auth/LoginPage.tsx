import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { Me } from "@/lib/types";
import { meQueryKey } from "./session";

const DEMO_USERS = [
  { email: "admin@navkar.demo", role: "Admin" },
  { email: "pm@navkar.demo", role: "Project manager" },
  { email: "site@navkar.demo", role: "Site engineer" },
];

export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantChoices, setTenantChoices] = useState<{ code: string; name: string }[] | null>(null);
  const [tenantCode, setTenantCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await api.post<Me>("/auth/login", { email, password, tenantCode: tenantCode || undefined });
      qc.setQueryData(meQueryKey, me);
      await navigate({ to: "/" });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.body as { tenants?: { code: string; name: string }[] };
        setTenantChoices(body.tenants ?? []);
        setTenantCode(body.tenants?.[0]?.code ?? "");
        setError("This email is used in more than one company. Choose the company.");
      } else {
        setError(err instanceof Error ? err.message : "Login failed");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-lg bg-brand-600 text-base font-bold text-white">C</div>
          <div>
            <p className="text-lg font-semibold text-brand-600">Cognecto PMIS</p>
            <p className="text-xs text-muted">Project management for physical infrastructure</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-xl border border-line bg-white p-6">
          <h1 className="text-lg font-semibold">Sign in</h1>
          <Field label="Email">
            <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </Field>
          <Field label="Password">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {tenantChoices && (
            <Field label="Company">
              <Select value={tenantCode} onChange={(e) => setTenantCode(e.target.value)}>
                {tenantChoices.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {error && <p className="text-sm text-bad">{error}</p>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Sign in
          </Button>
        </form>
        {import.meta.env.DEV && (
          <div className="mt-4 rounded-xl border border-dashed border-line bg-white/60 p-4 text-xs text-muted">
            <p className="mb-2 font-medium text-ink">Demo users (password demo1234)</p>
            <div className="space-y-1">
              {DEMO_USERS.map((u) => (
                <button
                  key={u.email}
                  type="button"
                  className="flex w-full justify-between rounded px-2 py-1 text-left hover:bg-slate-100"
                  onClick={() => {
                    setEmail(u.email);
                    setPassword("demo1234");
                  }}
                >
                  <span>{u.email}</span>
                  <span>{u.role}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
