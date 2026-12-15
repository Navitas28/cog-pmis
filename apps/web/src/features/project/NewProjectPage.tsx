import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { getPack, IMPORT_MAX_BYTES, type ProjectImportView, type VerticalKey } from "@pmis/shared";
import { Building2, Check, FileText, Route as RoadIcon, UploadCloud, X } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Page } from "@/components/Page";
import { Button, Card, CardBody, CardHeader, Field, Input, Segmented, Select } from "@/components/ui";
import { useToast } from "@/components/overlay";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { LabelScope, inSentence, useLabels } from "@/lib/labels";
import { PROJECT_IMPORTS_KEY, ProjectImportList } from "@/features/project-import/ProjectImportList";
import { SCHEDULE_EXTENSIONS } from "@/features/project-import/words";

type Start = "blank" | "file";

type Label = ReturnType<typeof useLabels>;

/** What each project type sets up, in the words of its vertical pack (read inside a LabelScope of that vertical). */
const TYPES: { key: VerticalKey; icon: typeof Building2; title: string; body: string; bullets: (L: Label) => string[] }[] = [
  {
    key: "building",
    icon: Building2,
    title: "Building",
    body: "Residential, commercial or institutional buildings.",
    bullets: (L) => [
      `${L("location", "many")} as a tree: ${["site", "building", "tower", "floor", "unit"].map((k) => inSentence(L(k))).join(", ")}`,
      `${L("progress")} by ${inSentence(L("stage"))}, for example ${inSentence(L("slab_cast"))}`,
      `3D ${inSentence(L("floor"))} view`,
    ],
  },
  {
    key: "road",
    icon: RoadIcon,
    title: "Road",
    body: "Highways, expressways, widening and rural roads.",
    bullets: (L) => [
      `${L("location", "many")} along ${inSentence(L("chainage"))} (km), split into ${inSentence(L("package", "many"))} and ${inSentence(L("stretch", "many"))}`,
      `${L("progress")} by ${inSentence(L("layer"))} over a km range`,
      `Map view along the ${inSentence(L("alignment"))}`,
    ],
  },
];

function TypeBullets({ bullets }: { bullets: (L: Label) => string[] }) {
  const L = useLabels();
  return (
    <ul className="mt-4 space-y-1.5 text-sm text-ink">
      {bullets(L).map((b) => (
        <li key={b} className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-brand-600" />
          {b}
        </li>
      ))}
    </ul>
  );
}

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
              <LabelScope vertical={t.key}>
                <TypeBullets bullets={t.bullets} />
              </LabelScope>
            </button>
          ))}
        </CardBody>
      </Card>
      {vertical && (
        <LabelScope vertical={vertical}>
          <DetailsForm vertical={vertical} />
        </LabelScope>
      )}
      <ProjectImportList />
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
  const [start, setStart] = useState<Start>("blank");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  function showErrors(e: Error) {
    if (e instanceof ApiError && (e.body as { issues?: { path: string; message: string }[] })?.issues) {
      setErrors(Object.fromEntries((e.body as { issues: { path: string; message: string }[] }).issues.map((i) => [i.path, i.message])));
    } else toast("error", e.message);
  }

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
    onError: showErrors,
  });

  // From a schedule file: the file is uploaded with the project fields and converted in the background (ADR 0026).
  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append("file", file!);
      const fields: Record<string, string> = {
        code: form.code,
        name: form.name,
        vertical,
        customerPartyId: form.customer && form.customer !== "__new" ? form.customer : "",
        newCustomerName: form.customer === "__new" ? form.newCustomerName : "",
        city: form.city,
        startDate: form.startDate,
        endDate: form.endDate,
      };
      for (const [k, v] of Object.entries(fields)) if (v.trim()) fd.append(k, v);
      return api.post<ProjectImportView>("/project-imports", fd);
    },
    onSuccess: async (v) => {
      await qc.invalidateQueries({ queryKey: PROJECT_IMPORTS_KEY });
      await navigate({ to: "/project-imports/$importId", params: { importId: v.id } });
    },
    onError: showErrors,
  });

  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (!SCHEDULE_EXTENSIONS.some((x) => f.name.toLowerCase().endsWith(x))) return setErrors((e) => ({ ...e, file: `Choose an MS Project or Primavera P6 file (${SCHEDULE_EXTENSIONS.join(", ")}).` }));
    if (f.size > IMPORT_MAX_BYTES) return setErrors((e) => ({ ...e, file: `The file is larger than ${IMPORT_MAX_BYTES / 1024 / 1024} MB.` }));
    setErrors(({ file: _, ...rest }) => rest);
    setFile(f);
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.code.trim()) errs.code = "Required";
    if (!form.name.trim()) errs.name = "Required";
    if (form.customer === "__new" && !form.newCustomerName.trim()) errs.newCustomerName = "Required";
    if (start === "blank" && vertical === "road" && !(Number(form.lengthKm) > 0)) errs.lengthM = "Enter the length in km";
    if (start === "file" && !file) errs.file = "Choose the schedule file";
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    if (start === "file") upload.mutate();
    else create.mutate();
  }

  return (
    <Card>
      <CardHeader
        title="2. Details"
        subtitle={start === "file" ? `The ${inSentence(L("location", "many"))}, ${inSentence(L("boq_item", "many"))} and ${inSentence(L("schedule"))} come from an MS Project or Primavera P6 file. You check them before anything is created.` : undefined}
        actions={
          <Segmented<Start>
            value={start}
            onChange={setStart}
            options={[
              { value: "blank", label: "Start empty" },
              { value: "file", label: "Create from a schedule file" },
            ]}
          />
        }
      />
      <CardBody>
        <form onSubmit={submit} className="grid gap-5 md:grid-cols-2">
          {start === "file" && (
            <div className="md:col-span-2">
              <Field label="Schedule file" htmlFor="schedule-file" error={errors.file}>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    pickFile(e.dataTransfer.files[0]);
                  }}
                  className={cn(
                    "flex flex-wrap items-center gap-4 rounded-xl border-2 border-dashed px-5 py-4 transition-colors",
                    dragOver ? "border-brand-500 bg-brand-50" : errors.file ? "border-red-300" : "border-brand-200",
                  )}
                >
                  <div className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">{file ? <FileText className="size-5" /> : <UploadCloud className="size-5" />}</div>
                  <div className="min-w-0 flex-1">
                    {file ? (
                      <>
                        <p className="truncate font-medium">{file.name}</p>
                        <p className="text-sm text-muted">{(file.size / 1024 / 1024).toLocaleString("en-IN", { maximumFractionDigits: 1 })} MB</p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium">Drop the schedule file here</p>
                        <p className="text-sm text-muted">MS Project (.mpp, .mpx, .xml) or Primavera P6 (.xer, .xml), up to {IMPORT_MAX_BYTES / 1024 / 1024} MB</p>
                      </>
                    )}
                  </div>
                  {file && (
                    <Button type="button" variant="ghost" size="sm" aria-label="Remove the file" onClick={() => setFile(null)}>
                      <X className="size-4" />
                    </Button>
                  )}
                  <Button type="button" onClick={() => fileInput.current?.click()}>
                    {file ? "Choose another" : "Choose file"}
                  </Button>
                  <input
                    ref={fileInput}
                    id="schedule-file"
                    type="file"
                    accept={SCHEDULE_EXTENSIONS.join(",")}
                    className="hidden"
                    onChange={(e) => {
                      pickFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
              </Field>
            </div>
          )}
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
          ) : start === "file" ? (
            <Field label="City">
              <Input value={form.city} onChange={set("city")} />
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
          {(start === "blank" || form.customer === "__new") && (
            <Field label="City">
              <Input value={form.city} onChange={set("city")} />
            </Field>
          )}
          {start === "file" && form.customer !== "__new" ? null : vertical === "road" && start === "blank" ? (
            <Field label="Length (km)" hint={`Creates the ${inSentence(L("alignment"))} and ${L(getPack(vertical).rootNodeType)} 1 covering the full length`} error={errors.lengthM}>
              <Input type="number" min="0" step="0.001" value={form.lengthKm} onChange={set("lengthKm")} placeholder="24" />
            </Field>
          ) : (
            <div className="hidden md:block" />
          )}
          <Field label="Start date" hint={start === "file" ? "Leave empty to take it from the file" : undefined}>
            <Input type="date" value={form.startDate} onChange={set("startDate")} />
          </Field>
          <Field label="Finish date" hint={start === "file" ? "Leave empty to take it from the file" : undefined} error={errors.endDate}>
            <Input type="date" value={form.endDate} onChange={set("endDate")} />
          </Field>
          <div className="flex justify-end gap-3 md:col-span-2">
            <Button type="button" onClick={() => navigate({ to: "/" })}>
              Cancel
            </Button>
            {start === "file" ? (
              <Button type="submit" variant="primary" loading={upload.isPending}>
                Upload and check
              </Button>
            ) : (
              <Button type="submit" variant="primary" loading={create.isPending}>
                Create project
              </Button>
            )}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
