import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { VerticalKey } from "@pmis/shared";
import { Building2, Check, Route as RoadIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Page } from "@/components/Page";
import { Button, Card, CardBody, CardHeader, Field, Input, Select } from "@/components/ui";
import { useToast } from "@/components/overlay";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { LabelScope, inSentence, useLabels } from "@/lib/labels";

const TYPES: { key: VerticalKey; icon: typeof Building2; title: string; body: string; bullets: string[] }[] = [
  {
    key: "building",
    icon: Building2,
    title: "Building",
    body: "Residential, commercial or institutional buildings.",
    bullets: ["Locations as a tree: site, building, tower, floor, unit", "Progress by stage, for example slab cast", "3D floor view"],
  },
  {
    key: "road",
    icon: RoadIcon,
    title: "Road",
    body: "Highways, expressways, widening and rural roads.",
    bullets: ["Locations along chainage (km), split into packages and stretches", "Progress by layer over a km range", "Map view along the alignment"],
  },
];

export function NewProjectPage() {
  const [vertical, setVertical] = useState<VerticalKey | null>(null);
  return (
    <Page title="New project" subtitle="Choose the type first. It sets up locations, progress tracking and dashboards for that kind of work.">
      <Card>
        <CardHeader title="1. Project type" />
        <CardBody className="grid gap-5 md:grid-cols-2">
          {TYPES.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setVertical(t.key)}
              className={cn(
                "relative rounded-xl border-2 p-6 text-left transition-colors",
                vertical === t.key ? "border-brand-600 bg-brand-50" : "border-line bg-white hover:border-brand-200",
              )}
            >
              {vertical === t.key && (
                <span className="absolute right-5 top-5 grid size-6 place-items-center rounded-full bg-brand-600 text-white">
                  <Check className="size-4" />
                </span>
              )}
              <div className="mb-4 grid size-12 place-items-center rounded-full bg-brand-100 text-brand-600">
                <t.icon className="size-6" />
              </div>
              <p className="text-lg font-semibold">{t.title}</p>
              <p className="mt-1 text-[0.9375rem] text-muted">{t.body}</p>
              <ul className="mt-4 space-y-1.5 text-sm text-ink">
                {t.bullets.map((b) => (
                  <li key={b} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand-600" />
                    {b}
                  </li>
                ))}
              </ul>
            </button>
          ))}
        </CardBody>
      </Card>
      {vertical && (
        <LabelScope vertical={vertical}>
          <DetailsForm vertical={vertical} />
        </LabelScope>
      )}
    </Page>
  );
}

function DetailsForm({ vertical }: { vertical: VerticalKey }) {
  const L = useLabels();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const customers = useQuery({ queryKey: ["parties", "customer"], queryFn: () => api.get<{ id: string; name: string }[]>("/parties?role=customer") });
  const groups = useQuery({ queryKey: ["portfolio-groups"], queryFn: () => api.get<{ id: string; fullName: string }[]>("/portfolio-groups") });
  const [form, setForm] = useState({ code: "", name: "", customer: "", newCustomerName: "", group: "", city: "", startDate: "", endDate: "", lengthKm: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const create = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>("/projects", {
        code: form.code,
        name: form.name,
        vertical,
        customerPartyId: form.customer && form.customer !== "__new" ? form.customer : undefined,
        newCustomerName: form.customer === "__new" ? form.newCustomerName : undefined,
        portfolioGroupId: form.group || null,
        city: form.city || undefined,
        startDate: form.startDate || undefined,
        endDate: form.endDate || undefined,
        lengthM: vertical === "road" && form.lengthKm ? Math.round(Number(form.lengthKm) * 1000) : undefined,
      }),
    onSuccess: async (p) => {
      await qc.invalidateQueries({ queryKey: ["projects"] });
      toast("ok", "Project created. Next, set up its locations.");
      await navigate({ to: "/projects/$projectId/locations", params: { projectId: p.id } });
    },
    onError: (e) => {
      if (e instanceof ApiError && (e.body as { issues?: { path: string; message: string }[] })?.issues) {
        setErrors(Object.fromEntries((e.body as { issues: { path: string; message: string }[] }).issues.map((i) => [i.path, i.message])));
      } else toast("error", e.message);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.code.trim()) errs.code = "Required";
    if (!form.name.trim()) errs.name = "Required";
    if (form.customer === "__new" && !form.newCustomerName.trim()) errs.newCustomerName = "Required";
    if (vertical === "road" && !(Number(form.lengthKm) > 0)) errs.lengthM = "Enter the length in km";
    setErrors(errs);
    if (Object.keys(errs).length === 0) create.mutate();
  }

  return (
    <Card>
      <CardHeader title="2. Details" />
      <CardBody>
        <form onSubmit={submit} className="grid gap-5 md:grid-cols-2">
          <Field label="Project name" error={errors.name}>
            <Input value={form.name} onChange={set("name")} placeholder={vertical === "road" ? "NH-48 widening, km 0 to 30" : "Lakeview Residences"} autoFocus />
          </Field>
          <Field label="Project code" hint="Short unique code used in reports" error={errors.code}>
            <Input value={form.code} onChange={set("code")} placeholder={vertical === "road" ? "NH48-W" : "LVR-01"} maxLength={30} />
          </Field>
          <Field label={L("customer")} error={errors.newCustomerName}>
            <Select value={form.customer} onChange={set("customer")}>
              <option value="">Select</option>
              {customers.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="__new">+ Add new {inSentence(L("customer"))}</option>
            </Select>
          </Field>
          {form.customer === "__new" ? (
            <Field label={`New ${inSentence(L("customer"))} name`} error={errors.newCustomerName}>
              <Input value={form.newCustomerName} onChange={set("newCustomerName")} />
            </Field>
          ) : (
            <Field label={L("portfolio_group")} hint="Optional grouping for reports">
              <Select value={form.group} onChange={set("group")}>
                <option value="">None</option>
                {groups.data?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.fullName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="City">
            <Input value={form.city} onChange={set("city")} />
          </Field>
          {vertical === "road" ? (
            <Field label="Length (km)" hint="Creates the alignment and Package 1 covering the full length" error={errors.lengthM}>
              <Input type="number" min="0" step="0.001" value={form.lengthKm} onChange={set("lengthKm")} placeholder="24" />
            </Field>
          ) : (
            <div className="hidden md:block" />
          )}
          <Field label="Start date">
            <Input type="date" value={form.startDate} onChange={set("startDate")} />
          </Field>
          <Field label="Finish date" error={errors.endDate}>
            <Input type="date" value={form.endDate} onChange={set("endDate")} />
          </Field>
          <div className="flex justify-end gap-3 md:col-span-2">
            <Button type="button" onClick={() => navigate({ to: "/" })}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={create.isPending}>
              Create project
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
