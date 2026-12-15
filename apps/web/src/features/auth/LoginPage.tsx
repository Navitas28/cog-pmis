import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { formatPhone, normalizePhone, OTP_LENGTH, phoneCountryOf } from "@pmis/shared";
import { Activity, ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Layers, type LucideIcon, MessageSquareText, ShieldCheck, Smartphone, Sparkles } from "lucide-react";
import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import logoUrl from "@/assets/cognecto-logo.svg";
import { PhoneCountrySelect, phonePlaceholder, useRememberedPhoneCountry } from "@/components/phone";
import { Button, Select } from "@/components/ui";
import { helpEnabledFor } from "@/features/help/hooks";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Me } from "@/lib/types";
import { meQueryKey } from "./session";

/** Seeded demo users (apps/api/src/db/seed/users.ts). Shown in development only. */
const DEMO_PASSWORD = "demo1234";
const DEMO_USERS = [
  { role: "Admin", phone: "+919000000001", email: "admin@navkar.demo" },
  { role: "Project manager", phone: "+919000000002" },
  { role: "Site engineer", phone: "+919000000003" },
  { role: "Planning engineer", phone: "+919000000005" },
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

type Mode = "phone" | "code" | "password";
type Company = { code: string; name: string };
interface CodeSent {
  phone: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  /** Only when no SMS is sent: the development SMS provider, or a demo company where demo codes are turned on. */
  devCode?: string;
}

/** A wait in seconds as the resend link shows it: seconds while short, then minutes, then hours (a locked phone). */
function waitLabel(seconds: number) {
  if (seconds < 90) return `${seconds}s`;
  if (seconds < 90 * 60) return `${Math.ceil(seconds / 60)} min`;
  return `${Math.ceil(seconds / 3600)} h`;
}

const SUBTITLE: Record<Mode, string> = {
  phone: "Enter your mobile number to get a sign-in code",
  code: "",
  password: "Company admins can sign in with email and password",
};

/**
 * Sign-in (ADR 0016): a one-time code sent to the phone by default; email and password for company admins.
 * When the phone or email belongs to people in more than one company, the API lists them and the person picks one.
 */
/** `next`: where to go after signing in. Only a path of this app, never another site. */
export function validateLoginSearch(s: Record<string, unknown>): { next?: string } {
  return typeof s.next === "string" && s.next.startsWith("/") && !s.next.startsWith("//") && !s.next.startsWith("/\\") ? { next: s.next } : {};
}

/**
 * Where to go after signing in: `next`, unless it is a Help screen and the person's company is not a test company
 * (ADR 0028). A browser left on Help by a tester keeps that path, and the next person to sign in there would land on
 * "Help is not available" instead of their portfolio.
 */
export function landingAfterSignIn(next: string | undefined, me: Me): string {
  if (!next) return "/";
  const path = next.split(/[?#]/)[0] ?? next;
  const isHelp = path === "/help" || path.startsWith("/help/");
  return isHelp && !helpEnabledFor(me) ? "/" : next;
}

export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const router = useRouter();
  const { next } = useSearch({ strict: false }) as { next?: string };
  const [mode, setMode] = useState<Mode>("phone");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useRememberedPhoneCountry();
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [tenantCode, setTenantCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // Each new code puts the cursor in the code field.
  useEffect(() => {
    if (mode === "code") codeInput.current?.focus();
  }, [mode, sent]);

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
    setCompanies(null);
    setTenantCode("");
    if (next !== "code") setCode("");
  }

  /** Runs one call with the busy state, and turns a list of companies (409) into the company picker. */
  async function run(call: () => Promise<void>, chooseMessage: string) {
    setBusy(true);
    setError(null);
    try {
      await call();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const list = (err.body as { tenants?: Company[] }).tenants ?? [];
        setCompanies(list);
        setTenantCode(list[0]?.code ?? "");
        setError(chooseMessage);
      } else {
        setError(err instanceof Error ? err.message : "Sign-in failed");
        // Asked for a code too soon: the resend link counts down the wait the API gave.
        const wait = err instanceof ApiError && err.status === 429 ? (err.body as { retryAfterSeconds?: number }).retryAfterSeconds : undefined;
        if (wait) setResendIn(wait);
      }
    } finally {
      setBusy(false);
    }
  }

  async function signedIn(me: Me) {
    qc.setQueryData(meQueryKey, me);
    const to = landingAfterSignIn(next, me);
    if (to !== "/") router.history.push(to);
    else await navigate({ to: "/" });
  }

  function sendCode(e?: FormEvent) {
    e?.preventDefault();
    const normal = normalizePhone(phone, country);
    if (!normal) {
      setError("Enter a valid mobile number. Pick the country code first if it is not yours.");
      return;
    }
    // A number typed with its own "+" code picks that country for next time.
    const typed = phoneCountryOf(normal);
    if (typed && typed !== country) setCountry(typed);
    return run(async () => {
      const res = await api.post<CodeSent>("/auth/otp/request", { phone: normal });
      setSent(res);
      setCode("");
      setCompanies(null);
      setTenantCode("");
      setResendIn(res.resendAfterSeconds);
      setMode("code");
    }, "");
  }

  function verifyCode(e: FormEvent) {
    e.preventDefault();
    if (!sent) return;
    return run(async () => {
      await signedIn(await api.post<Me>("/auth/otp/verify", { phone: sent.phone, code, tenantCode: tenantCode || undefined }));
    }, "This phone number is used in more than one company. Choose the company.").then(() => codeInput.current?.select());
  }

  function signInWithPassword(e: FormEvent) {
    e.preventDefault();
    return run(async () => {
      await signedIn(await api.post<Me>("/auth/login", { email, password, tenantCode: tenantCode || undefined }));
    }, "This email is used in more than one company. Choose the company.");
  }

  const demoUsers = mode === "password" ? DEMO_USERS.filter((u) => u.email) : DEMO_USERS;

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
          <p className="mt-2 text-base text-muted">
            {mode === "code" && sent ? (
              <>
                We sent a {OTP_LENGTH}-digit code to <span className="font-medium whitespace-nowrap text-ink">{formatPhone(sent.phone)}</span>
              </>
            ) : (
              SUBTITLE[mode]
            )}
          </p>

          {import.meta.env.DEV && mode !== "code" && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-line bg-slate-50 px-4 py-3.5 text-sm">
              <span className="text-muted">Demo users:</span>
              {demoUsers.map((u, i) => (
                <Fragment key={u.role}>
                  {i > 0 && <span className="hidden h-4 w-px bg-line sm:block" aria-hidden />}
                  <button
                    type="button"
                    title={mode === "password" ? u.email : formatPhone(u.phone)}
                    className="rounded font-medium text-brand-600 hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
                    onClick={() => {
                      if (mode === "password") {
                        setEmail(u.email ?? "");
                        setPassword(DEMO_PASSWORD);
                      } else {
                        setPhone(formatPhone(u.phone));
                      }
                      setError(null);
                    }}
                  >
                    {u.role}
                  </button>
                </Fragment>
              ))}
            </div>
          )}

          {mode === "phone" && (
            <form onSubmit={sendCode} className="mt-8 space-y-6" noValidate>
              <AuthField label="Mobile number" htmlFor="login-phone">
                <div className="flex gap-2">
                  <PhoneCountrySelect value={country} onChange={setCountry} className="h-11 rounded-xl border border-transparent bg-slate-50 px-4" />
                  <div className="relative flex-1">
                  <Smartphone className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-slate-400" aria-hidden />
                  <input
                    id="login-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    autoFocus
                    placeholder={phonePlaceholder(country)}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={cn(inputClass, "pl-12")}
                  />
                  </div>
                </div>
              </AuthField>
              <ErrorNote error={error} />
              <Button type="submit" variant="primary" className="h-11 w-full rounded-xl font-semibold" loading={busy}>
                Send code
                {!busy && <ArrowRight className="size-4" />}
              </Button>
            </form>
          )}

          {mode === "code" && sent && (
            <form onSubmit={verifyCode} className="mt-8 space-y-6">
              {sent.devCode && (
                <div className="flex items-center gap-3 rounded-xl bg-brand-50 px-4 py-3.5 text-sm">
                  <MessageSquareText className="size-5 shrink-0 text-brand-600" aria-hidden />
                  <p className="flex-1 text-ink">
                    No SMS is sent here. Your code is <span className="font-semibold tracking-[0.12em] whitespace-nowrap tabular-nums">{sent.devCode}</span>
                  </p>
                  <button
                    type="button"
                    className="rounded font-medium text-brand-600 hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
                    onClick={() => {
                      setCode(sent.devCode ?? "");
                      setError(null);
                    }}
                  >
                    Use code
                  </button>
                </div>
              )}
              <AuthField label="Sign-in code">
                <input
                  ref={codeInput}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern={`\\d{${OTP_LENGTH}}`}
                  maxLength={OTP_LENGTH}
                  required
                  placeholder={"0".repeat(OTP_LENGTH)}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className={cn(inputClass, "indent-[0.5em] text-center text-xl font-semibold tracking-[0.5em] tabular-nums placeholder:font-normal placeholder:text-slate-300")}
                />
              </AuthField>
              <CompanyPicker companies={companies} value={tenantCode} onChange={setTenantCode} />
              <ErrorNote error={error} />
              <Button type="submit" variant="primary" className="h-11 w-full rounded-xl font-semibold" loading={busy} disabled={code.length !== OTP_LENGTH}>
                Sign in
                {!busy && <ArrowRight className="size-4" />}
              </Button>
              <div className="flex items-center justify-between text-sm">
                <button type="button" onClick={() => switchTo("phone")} className={linkClass}>
                  <ArrowLeft className="size-4" />
                  Change number
                </button>
                {resendIn > 0 ? (
                  <span className="text-muted tabular-nums">Resend code in {waitLabel(resendIn)}</span>
                ) : (
                  <button type="button" onClick={() => void sendCode()} disabled={busy} className={linkClass}>
                    Resend code
                  </button>
                )}
              </div>
            </form>
          )}

          {mode === "password" && (
            <form onSubmit={signInWithPassword} className="mt-8 space-y-6">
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
              <CompanyPicker companies={companies} value={tenantCode} onChange={setTenantCode} />
              <ErrorNote error={error} />
              <Button type="submit" variant="primary" className="h-11 w-full rounded-xl font-semibold" loading={busy}>
                Sign in
                {!busy && <ArrowRight className="size-4" />}
              </Button>
            </form>
          )}

          <div className="mt-6 flex items-center gap-4 text-xs font-semibold tracking-[0.08em] text-slate-400 uppercase">
            <span className="h-px flex-1 bg-line" aria-hidden />
            or
            <span className="h-px flex-1 bg-line" aria-hidden />
          </div>
          {mode === "password" ? (
            <Button type="button" variant="secondary" className="mt-6 h-11 w-full rounded-xl font-semibold" onClick={() => switchTo("phone")}>
              <Smartphone className="size-4" />
              Sign in with your phone
            </Button>
          ) : (
            <Button type="button" variant="secondary" className="mt-6 h-11 w-full rounded-xl font-semibold" onClick={() => switchTo("password")}>
              <KeyRound className="size-4" />
              Company admin? Use email and password
            </Button>
          )}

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

function CompanyPicker({ companies, value, onChange }: { companies: Company[] | null; value: string; onChange: (code: string) => void }) {
  if (!companies) return null;
  return (
    <AuthField label="Company">
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-11 rounded-xl bg-slate-50">
        {companies.map((t) => (
          <option key={t.code} value={t.code}>
            {t.name}
          </option>
        ))}
      </Select>
    </AuthField>
  );
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-bad">
      {error}
    </p>
  );
}

const linkClass =
  "inline-flex items-center gap-1.5 rounded font-medium text-brand-600 hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50";

const inputClass =
  "h-11 w-full rounded-xl border border-transparent bg-slate-50 px-4 text-[0.9375rem] text-ink placeholder:text-slate-400 transition-colors focus:border-brand-500 focus:bg-white focus:ring-3 focus:ring-brand-100 focus:outline-none";

/** `htmlFor`: the field holds more than one control, so the label names the one with this id instead of wrapping them. */
function AuthField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  const labelClass = "mb-2 block text-xs font-semibold tracking-[0.08em] text-muted uppercase";
  if (htmlFor) {
    return (
      <div>
        <label htmlFor={htmlFor} className={labelClass}>
          {label}
        </label>
        {children}
      </div>
    );
  }
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      {children}
    </label>
  );
}
