import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Activity, ArrowRight, Eye, EyeOff, Layers, type LucideIcon, ShieldCheck, Sparkles } from "lucide-react";
import { type FormEvent, Fragment, type ReactNode, useState } from "react";
import logoUrl from "@/assets/cognecto-logo.svg";
import { Button, Select } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Me } from "@/lib/types";
import { meQueryKey } from "./session";

const DEMO_PASSWORD = "demo1234";
const DEMO_USERS = [
  { email: "admin@navkar.demo", role: "Admin" },
  { email: "pm@navkar.demo", role: "Project manager" },
  { email: "site@navkar.demo", role: "Site engineer" },
];

const FEATURES: { icon: LucideIcon; tone: string; title: string; text: string }[] = [
  {
    icon: Activity,
    tone: "text-slate-300",
    title: "Live progress roll-up",
    text: "Every progress entry rolls up from the work front to the portfolio, with its full history kept.",
  },
  {
    icon: ShieldCheck,
    tone: "text-emerald-400",
    title: "Money you can trace",
    text: "Budgets and costs load from the confirmed bill of quantities and the baseline schedule.",
  },
  {
    icon: Sparkles,
    tone: "text-violet-400",
    title: "AI that suggests, never decides",
    text: "Photon AI observations arrive as suggestions. Your team accepts or rejects each one.",
  },
  {
    icon: Layers,
    tone: "text-sky-400",
    title: "Buildings and roads",
    text: "Stack and map views fit both vertical and linear projects from day one.",
  },
];

const SUPPORT_EMAIL = "info@cognecto.com";

export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="flex min-h-full bg-white">
      <aside className="hidden w-1/2 flex-col bg-[#22263a] px-16 py-12 text-white lg:flex xl:px-20">
        <div className="my-auto max-w-xl">
          <span className="inline-block rounded-full bg-white/10 px-4 py-1.5 text-xs font-semibold tracking-[0.12em] text-slate-200 uppercase">
            Project management information system
          </span>
          <h2 className="mt-7 text-4xl leading-[1.1] font-bold tracking-tight text-balance 2xl:text-5xl">
            Plan, build and track infrastructure in one place.
          </h2>
          <p className="mt-5 text-base leading-relaxed text-slate-300">
            Cognecto PMIS connects the bill of quantities, the schedule and progress from the field, so every team works from the same numbers.
          </p>

          <ul className="mt-10 space-y-6">
            {FEATURES.map(({ icon: Icon, tone, title, text }) => (
              <li key={title} className="flex gap-4">
                <Icon className={cn("mt-0.5 size-5 shrink-0", tone)} strokeWidth={1.75} />
                <div>
                  <p className="text-base font-semibold">{title}</p>
                  <p className="mt-1 leading-relaxed text-slate-300">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          <img src={logoUrl} alt="Cognecto" className="mb-12 h-8 w-auto" />
          <h1 className="text-3xl font-bold tracking-tight">Sign in</h1>
          <p className="mt-2 text-base text-muted">Enter your credentials to access the platform</p>

          {import.meta.env.DEV && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-line bg-slate-50 px-4 py-3.5 text-sm">
              <span className="text-muted">Demo users:</span>
              {DEMO_USERS.map((u, i) => (
                <Fragment key={u.email}>
                  {i > 0 && <span className="hidden h-4 w-px bg-line sm:block" aria-hidden />}
                  <button
                    type="button"
                    title={u.email}
                    className="rounded font-medium text-brand-600 hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
                    onClick={() => {
                      setEmail(u.email);
                      setPassword(DEMO_PASSWORD);
                      setError(null);
                    }}
                  >
                    {u.role}
                  </button>
                </Fragment>
              ))}
            </div>
          )}

          <form onSubmit={submit} className="mt-8 space-y-6">
            <AuthField label="Email address">
              <input
                type="email"
                autoComplete="username"
                required
                autoFocus
                placeholder="name@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
              />
            </AuthField>
            <AuthField label="Password">
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={cn(inputClass, "pr-11")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide characters" : "Show characters"}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-xl text-slate-400 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500"
                >
                  {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            </AuthField>
            {tenantChoices && (
              <AuthField label="Company">
                <Select value={tenantCode} onChange={(e) => setTenantCode(e.target.value)} className="h-11 rounded-xl bg-slate-50">
                  {tenantChoices.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </AuthField>
            )}
            {error && (
              <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-bad">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" className="h-11 w-full rounded-xl font-semibold" loading={busy}>
              Sign in
              {!busy && <ArrowRight className="size-4" />}
            </Button>
          </form>

          <div className="mt-10 rounded-xl bg-slate-50 px-6 py-6 text-center">
            <p className="font-semibold">Need an account?</p>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">To sign up or get platform access, reach out to our team at</p>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="mt-1 inline-block text-sm font-medium text-brand-600 hover:underline">
              {SUPPORT_EMAIL}
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}

const inputClass =
  "h-11 w-full rounded-xl border border-transparent bg-slate-50 px-4 text-[0.9375rem] text-ink placeholder:text-slate-400 transition-colors focus:border-brand-500 focus:bg-white focus:ring-3 focus:ring-brand-100 focus:outline-none";

function AuthField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-semibold tracking-[0.08em] text-muted uppercase">{label}</span>
      {children}
    </label>
  );
}
