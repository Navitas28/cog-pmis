import type { ProjectImportPreview } from "@pmis/shared";
import { AlertTriangle, CalendarDays, Info, MapPin } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, Card, CardBody, CardHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { issueGroups, type LocationTreeNode, locationTree } from "./outline";
import { issueKindWords, ROLE_CHIP, roleLabel, WEEKDAY_SHORT } from "./words";

const FIRST_ITEMS = 40;

/** The preview (ADR 0026): what the commit creates, the schedule's calendar and baseline, and the issues found. */
export function PreviewStep({ preview }: { preview: ProjectImportPreview }) {
  const L = useLabels();
  const groups = useMemo(() => issueGroups(preview.issues), [preview.issues]);
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <LocationsCard preview={preview} />
        <Card>
          <CardHeader
            title="Issues found"
            subtitle={groups.length ? "Shown for you to check, never fixed on their own. Fix them in the file and upload it again, or carry on and fix them later." : undefined}
          />
          <CardBody className="space-y-4">
            {groups.length === 0 && <p className="text-[0.9375rem] text-muted">No issues found in the file.</p>}
            {groups.map((g) => {
              const w = issueKindWords(g.kind, L);
              return (
                <section key={g.kind} aria-label={w.title} className={cn("rounded-xl border px-5 py-4", g.severity === "warning" ? "border-amber-200 bg-amber-50/60" : "border-line")}>
                  <div className="flex items-start gap-3">
                    {g.severity === "warning" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" /> : <Info className="mt-0.5 size-4 shrink-0 text-brand-600" />}
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 font-medium">
                        {w.title}
                        <Badge tone={g.severity === "warning" ? "warn" : "neutral"}>{g.issues.length.toLocaleString("en-IN")}</Badge>
                      </p>
                      <p className="mt-0.5 text-[0.8125rem] text-muted">{w.body}</p>
                      <IssueList messages={g.issues.map((i) => i.message)} />
                    </div>
                  </div>
                </section>
              );
            })}
          </CardBody>
        </Card>
      </div>

      <BoqItemsCard preview={preview} />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title={L("schedule")} />
          <CardBody>
            <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-3 text-[0.9375rem]">
              <dt className="text-muted">Dates</dt>
              <dd>
                {preview.dates.start ? `${formatDate(preview.dates.start)} to ${formatDate(preview.dates.finish)}` : "Not in the file"}
              </dd>
              <dt className="text-muted">Calendar</dt>
              <dd>
                {preview.calendar ? (
                  <>
                    <span className="flex items-center gap-2">
                      <CalendarDays className="size-4 text-brand-600" />
                      {preview.calendar.name}: {preview.calendar.workdays.map((d) => WEEKDAY_SHORT[d] ?? d).join(", ")}, {preview.calendar.hoursPerDay} hours a day
                    </span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted">
                      {preview.calendar.holidays.length === 0
                        ? "No holidays in the file. Add them in the company calendar later."
                        : `${preview.calendar.holidays.length} ${preview.calendar.holidays.length === 1 ? "holiday" : "holidays"}${preview.calendar.holidaysLeftOut ? `, ${preview.calendar.holidaysLeftOut} more left out` : ""}`}
                    </span>
                  </>
                ) : (
                  "Not in the file; the company calendar is used"
                )}
              </dd>
              <dt className="text-muted">{L("baseline")} 1</dt>
              <dd>{preview.baseline.present ? `From the file's baseline${preview.baseline.name ? ` "${preview.baseline.name}"` : ""}` : "From the planned dates (the file has no baseline)"}</dd>
              <dt className="text-muted">Links</dt>
              <dd className="tabular">{preview.links.toLocaleString("en-IN")} between {inSentence(L("activity", "many"))}</dd>
            </dl>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="What the import assumes" subtitle="Read from the file or decided for you; check these before you create." />
          <CardBody>
            <ul className="space-y-2.5 text-[0.9375rem]">
              {preview.inferred.map((i) => (
                <li key={i.key} className="flex gap-2.5">
                  <Info className="mt-0.5 size-4 shrink-0 text-brand-600" />
                  <span>{i.message}</span>
                </li>
              ))}
              {preview.fileWarnings.map((w) => (
                <li key={w} className="flex gap-2.5 text-amber-900">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function IssueList({ messages }: { messages: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? messages : messages.slice(0, 4);
  return (
    <>
      <ul className="mt-2 space-y-1 text-sm text-ink">
        {shown.map((m) => (
          <li key={m} className="flex gap-2">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-slate-400" />
            <span>{m}</span>
          </li>
        ))}
      </ul>
      {messages.length > shown.length && (
        <button type="button" className="mt-1.5 text-sm font-medium text-brand-700 hover:underline" onClick={() => setAll(true)}>
          Show {messages.length - shown.length} more
        </button>
      )}
    </>
  );
}

function LocationsCard({ preview }: { preview: ProjectImportPreview }) {
  const L = useLabels();
  const tree = useMemo(() => locationTree(preview.locations), [preview.locations]);
  return (
    <Card>
      <CardHeader title={`${L("location", "many")} to create`} subtitle={`The ${inSentence(L("location"))} tree read from the outline and names. Marked lines are added to complete the tree.`} />
      <CardBody>
        {tree.length === 0 ? (
          <p className="text-[0.9375rem] text-muted">No {inSentence(L("location", "many"))} found in the file.</p>
        ) : (
          <ul role="tree" aria-label={L("location", "many")} className="space-y-0.5">
            {tree.map((n) => (
              <LocationRow key={n.code} node={n} depth={0} />
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function LocationRow({ node, depth }: { node: LocationTreeNode; depth: number }) {
  const L = useLabels();
  return (
    <li role="treeitem" aria-selected={false} aria-label={node.name}>
      <div className="flex items-center gap-2 rounded-lg py-1.5 pr-2 text-[0.9375rem] hover:bg-slate-50" style={{ paddingLeft: `${0.5 + depth * 1.25}rem` }}>
        <MapPin className="size-4 shrink-0 text-emerald-600" />
        <span className="text-ink">{node.name}</span>
        <span className="text-[0.8125rem] text-muted">{L(node.nodeType)}</span>
        {node.added && <Badge tone="brand">Added</Badge>}
      </div>
      {node.children.length > 0 && (
        <ul className="space-y-0.5">
          {node.children.map((c) => (
            <LocationRow key={c.code} node={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function BoqItemsCard({ preview }: { preview: ProjectImportPreview }) {
  const L = useLabels();
  const [all, setAll] = useState(false);
  const items = preview.boqItems;
  const shown = all ? items : items.slice(0, FIRST_ITEMS);
  const count = (role: "boq_group" | "boq_item" | "sub_item") => items.filter((i) => i.role === role).length;
  const depth = useMemo(() => {
    const byCode = new Map(items.map((i) => [i.code, i]));
    const d = (code: string | null, n = 0): number => (code && byCode.has(code) && n < 20 ? d(byCode.get(code)!.parentCode, n + 1) : n);
    return new Map(items.map((i) => [i.code, d(i.parentCode)]));
  }, [items]);
  return (
    <Card>
      <CardHeader
        title={`Draft ${inSentence(L("boq_item", "many"))}`}
        subtitle={`${count("boq_group")} ${inSentence(L("boq_group", count("boq_group") === 1 ? "one" : "many"))}, ${count("boq_item")} ${inSentence(L("boq_item", count("boq_item") === 1 ? "one" : "many"))} and ${count("sub_item")} ${inSentence(L("sub_item", count("sub_item") === 1 ? "one" : "many"))}, with codes from the outline. Unit, quantity and rate stay empty until you fill them or import the ${L("boq")}.`}
      />
      <CardBody>
        {items.length === 0 ? (
          <p className="text-[0.9375rem] text-muted">No {inSentence(L("boq_item", "many"))}: no level stands for them.</p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm" aria-label={`Draft ${inSentence(L("boq_item", "many"))}`}>
                <thead>
                  <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                    <th className="w-32 px-4 py-2.5 font-semibold">Code</th>
                    <th className="px-4 py-2.5 font-semibold">Name</th>
                    <th className="w-40 px-4 py-2.5 font-semibold">Kind</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((i) => (
                    <tr key={i.code} className="border-b border-line last:border-b-0">
                      <td className="tabular px-4 py-2 text-muted">{i.code}</td>
                      <td className={cn("px-4 py-2", i.role === "boq_group" && "font-semibold")} style={{ paddingLeft: `${1 + (depth.get(i.code) ?? 0) * 1.25}rem` }}>
                        {i.name}
                      </td>
                      <td className="px-4 py-2">
                        <span className={cn("rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium", ROLE_CHIP[i.role])}>{roleLabel(i.role, L)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {items.length > shown.length && (
              <div className="mt-3 flex justify-center">
                <Button size="sm" variant="pill" onClick={() => setAll(true)}>
                  Show all {items.length.toLocaleString("en-IN")}
                </Button>
              </div>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
