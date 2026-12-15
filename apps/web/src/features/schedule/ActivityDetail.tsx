import { Link2 } from "lucide-react";
import type { ReactNode } from "react";
import { Drawer } from "@/components/overlay";
import { Badge, Button } from "@/components/ui";
import { sourceFieldList } from "@/features/imports/source-fields";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityRow } from "@/lib/types";

/**
 * One activity as its schedule file gave it (ADR 0025): its ids in the file (WBS, the P6 Activity ID, the task's
 * Unique ID), dates and predecessors, the location and BOQ items it is meant for (pending linked work while they
 * have no allocation, ADR 0026), and the file's activity codes and UDFs.
 */
export function ActivityDetail({ activity: a, canLink, onLink, onClose }: { activity: ActivityRow; canLink: boolean; onLink: () => void; onClose: () => void }) {
  const L = useLabels();
  const fields = sourceFieldList(a.sourceFields);
  const codes = fields.filter((f) => f.kind === "code");
  const udfs = fields.filter((f) => f.kind === "udf");
  const pending = a.gaps.includes("activity_pending_link");
  const named = !!(a.linkLocation || a.linkItems);
  return (
    <Drawer
      open
      onClose={onClose}
      title={a.name}
      subtitle={`${L("activity")} ${a.code}${a.isSummary ? ", a summary of the ones under it" : ""}`}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {canLink && !a.isSummary && (
            <Button variant="primary" onClick={onLink}>
              <Link2 className="size-4" /> {a.linkCount ? `${a.linkCount} linked` : "Link work"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        <Section title="Schedule">
          {/* A P6 activity's WBS column is its Activity ID: shown once. A P6 WBS summary shows its WBS code, not its key. */}
          {a.code !== a.sourceActivityId && <Fact label="WBS" value={a.code} />}
          {a.sourceActivityId && <Fact label={`${L("activity")} ID`} value={a.sourceActivityId} />}
          {a.externalId && <Fact label="Unique ID" value={a.externalId} />}
          <Fact label="Planned" value={a.plannedStart ? `${formatDate(a.plannedStart)} - ${formatDate(a.plannedFinish)}` : "-"} />
          {a.projectedStart && <Fact label="Projected" value={`${formatDate(a.projectedStart)} - ${formatDate(a.projectedFinish)}`} />}
          {a.owner && <Fact label="Owner" value={a.owner} />}
          <Fact wide label="Predecessors" value={a.predecessors.length ? a.predecessors.join(", ") : "None"} />
        </Section>

        {!a.isSummary && (
          <Section title={`Linked ${L("boq")} work`}>
            {named ? (
              <>
                {a.linkLocation && <Fact wide label={L("location")} value={a.linkLocation} />}
                {a.linkItems && <Fact wide label={L("boq_item", "many")} value={a.linkItems} />}
              </>
            ) : (
              <Fact wide label="Named in the file" value="None" />
            )}
            <div className="col-span-2">
              {a.linkCount > 0 ? (
                <Badge tone="ok">
                  {a.linkCount} {a.linkCount === 1 ? inSentence(L("allocation")) : inSentence(L("allocation", "many"))} linked
                </Badge>
              ) : pending ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[0.8125rem] text-amber-900">Pending: links once this work is in the {L("boq")} with a quantity assigned.</p>
              ) : (
                <p className="text-[0.8125rem] text-muted">Not linked to any work.</p>
              )}
            </div>
          </Section>
        )}

        {codes.length > 0 && (
          <Section title={`${L("activity")} codes`}>
            {codes.map((f) => (
              <Fact key={f.name} label={f.name} value={f.value} />
            ))}
          </Section>
        )}
        {udfs.length > 0 && (
          <Section title="User-defined fields">
            {udfs.map((f) => (
              <Fact key={f.name} wide={f.value.length > 24} label={f.name} value={f.value} />
            ))}
          </Section>
        )}
      </div>
    </Drawer>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 rounded-xl border border-line px-5 py-4 text-sm">{children}</dl>
    </section>
  );
}

function Fact({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-[0.8125rem] text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-ink">{value}</dd>
    </div>
  );
}
