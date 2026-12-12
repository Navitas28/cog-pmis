import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { aiVarianceLevel, type Settings } from "@pmis/shared";
import { Camera, Check, ScanEye, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, Segmented, StatTile } from "@/components/ui";
import { useAccess, useMe } from "@/features/auth/session";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationProgress, LocationProgressResponse, ObservationRow } from "@/lib/types";
import { isEstimate, observedRange, observedWork, rangeEffect } from "./observed";

const pts = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} pts`;
type AiThreshold = Pick<Settings, "aiVarianceThresholdPts">;
const TONE = { flag: "bad", warn: "warn", ok: "ok" } as const;
/** Tone of a reported vs AI difference against the project's variance threshold. */
const varianceTone = (v: number, t: AiThreshold) => TONE[aiVarianceLevel(v, t)];
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Query keys whose data changes when an observation is accepted (progress moves). */
const AFFECTED = ["observations", "progress-locations", "progress-entries", "curve", "projects", "item-position", "linear-map", "activities"];

/**
 * AI observations from Photon (domain model 22): reported vs AI estimate by location, and the review queue.
 * AI informs, people decide: accepting records an "AI accepted" progress entry; rejecting needs a reason.
 */
export function ObservationsPage() {
  const projectId = useProjectId();
  const project = useProject();
  const { data: me } = useMe();
  const { can } = useAccess();
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<"open" | "reviewed">("open");
  const list = useQuery({ queryKey: ["observations", projectId, tab], queryFn: () => api.get<ObservationRow[]>(`/projects/${projectId}/observations?status=${tab}`) });
  const open = useQuery({ queryKey: ["observations", projectId, "open"], queryFn: () => api.get<ObservationRow[]>(`/projects/${projectId}/observations?status=open`) });
  const locations = useQuery({ queryKey: ["progress-locations", projectId], queryFn: () => api.get<LocationProgressResponse>(`/projects/${projectId}/progress/locations`) });
  const [accepting, setAccepting] = useState<ObservationRow | null>(null);
  const [rejecting, setRejecting] = useState<ObservationRow | null>(null);

  const refresh = async () => {
    await Promise.all(AFFECTED.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  };
  const sample = useMutation({
    mutationFn: () => api.post<{ received: number }>(`/projects/${projectId}/observations/sample`, { count: 6 }),
    onSuccess: async (r) => {
      toast("ok", `${r.received} sample ${inSentence(L("observation", "many"))} received`);
      setTab("open");
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  if (project.isLoading || list.isLoading || locations.isLoading) return <PageLoading />;
  if (project.error || list.error || locations.error) return <ErrorNote error={project.error ?? list.error ?? locations.error} />;

  const openRows = open.data ?? [];
  const needReview = openRows.filter((o) => o.status === "pending_review").length;
  const withAi = locations.data!.locations.filter((l) => l.ai);
  const settings = project.data!.settings;
  const flagged = withAi.filter((l) => aiVarianceLevel(l.ai!.variance, settings) === "flag" && !locations.data!.locations.some((c) => c.parentId === l.id && c.ai));
  // The Photon simulator is a demo tool: only demo tenants have it (the API answers 404 for others).
  const canSimulate = me?.tenant?.demo === true && can("observations", "create");
  // Approve accepts an observation, reject rejects it (ADR 0019).
  const canReview = { accept: can("observations", "approve"), reject: can("observations", "reject") };

  return (
    <Page
      title={L("observation", "many")}
      subtitle="From Photon. AI informs, people decide: nothing changes progress until someone accepts it."
      actions={
        canSimulate && (
          <Button onClick={() => sample.mutate()} loading={sample.isPending} title="Generate sample observations through the public API rules, as Photon would send them">
            <Sparkles className="size-4" /> Simulate Photon
          </Button>
        )
      }
    >
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label="Open" value={openRows.length} sub="Waiting for a decision" />
        <StatTile tone="peach" label="Low confidence" value={needReview} valueTone={needReview ? "warn" : undefined} sub={`Below ${settings.aiConfidenceThreshold.toFixed(2)}: not shown as ${inSentence(L("ai_estimate"))}`} />
        <StatTile tone="blue" label={`${L("location", "many")} to check`} value={flagged.length} valueTone={flagged.length ? "bad" : "ok"} sub={`Reported and AI differ by ${settings.aiVarianceThresholdPts} pts or more`} />
        <StatTile tone="mint" label={`${L("location", "many")} seen by AI`} value={withAi.filter((l) => !locations.data!.locations.some((c) => c.parentId === l.id && c.ai)).length} sub="With a current estimate" />
      </div>

      <Card>
        <CardHeader
          title={`Reported vs ${inSentence(L("ai_estimate"))}`}
          subtitle={`Only work with an ${inSentence(L("ai_estimate"))} is compared. Weighted by value. Variance = reported minus AI.`}
        />
        <CardBody className="px-0 pb-2 pt-2">
          {withAi.length === 0 ? (
            <div className="px-7 pb-5">
              <EmptyState icon={ScanEye} title={`No ${inSentence(L("ai_estimate", "many"))} yet`} body="Estimates appear when Photon sends observations with enough confidence, or when one is accepted." />
            </div>
          ) : (
            <VarianceTable rows={withAi} all={locations.data!.locations} ai={settings} />
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Review queue"
          subtitle="Accept to record the AI's figure as progress, with source AI accepted. Reject with a reason; Photon gets it back as feedback."
          actions={
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: "open", label: `Open (${openRows.length})` },
                { value: "reviewed", label: "Reviewed" },
              ]}
            />
          }
        />
        <CardBody className="pt-2">
          {!list.data!.length ? (
            <EmptyState
              icon={ScanEye}
              title={tab === "open" ? `No open ${inSentence(L("observation", "many"))}` : "Nothing reviewed yet"}
              body={tab === "open" ? "New observations from Photon appear here." : undefined}
            />
          ) : (
            <ul className="divide-y divide-line">
              {list.data!.map((o) => (
                <ObservationItem key={o.id} o={o} ai={settings} canReview={canReview} onAccept={() => setAccepting(o)} onReject={() => setRejecting(o)} />
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {accepting && <AcceptModal projectId={projectId} o={accepting} onClose={() => setAccepting(null)} onDone={refresh} />}
      {rejecting && <RejectModal projectId={projectId} o={rejecting} onClose={() => setRejecting(null)} onDone={refresh} />}
    </Page>
  );
}

/** Locations with an AI estimate in tree order; leaf rows beyond the threshold are highlighted. */
function VarianceTable({ rows, all, ai }: { rows: LocationProgress[]; all: LocationProgress[]; ai: AiThreshold }) {
  const L = useLabels();
  const ordered = useMemo(() => {
    const keep = new Set(rows.map((r) => r.id));
    const children = new Map<string | null, LocationProgress[]>();
    for (const r of all) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
    const out: LocationProgress[] = [];
    const walk = (p: string | null) => {
      for (const r of children.get(p) ?? []) {
        if (keep.has(r.id)) out.push(r);
        walk(r.id);
      }
    };
    walk(null);
    return out;
  }, [rows, all]);
  const minDepth = Math.min(...ordered.map((r) => r.depth));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
            <th className="px-7 py-2.5 font-semibold">{L("location")}</th>
            <th className="px-4 py-2.5 text-right font-semibold">Reported</th>
            <th className="px-4 py-2.5 text-right font-semibold">{L("ai_estimate")}</th>
            <th className="px-7 py-2.5 text-right font-semibold">Variance</th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((r) => {
            const v = r.ai!.variance;
            return (
              <tr key={r.id} aria-label={r.name} className={cn("border-b border-line last:border-b-0", aiVarianceLevel(v, ai) === "flag" && "bg-red-50/40")}>
                <td className="px-7 py-2.5">
                  <span style={{ paddingLeft: (r.depth - minDepth) * 18 }} className="inline-block">
                    <span className="font-medium">{r.name}</span>
                    <span className="ml-2 text-xs text-muted">{L(r.nodeType)}</span>
                  </span>
                </td>
                <td className="tabular px-4 py-2.5 text-right">{formatPercent(r.ai!.reportedPercent)}</td>
                <td className="tabular px-4 py-2.5 text-right text-ai">{formatPercent(r.ai!.percent)}</td>
                <td className="px-7 py-2.5 text-right">
                  <Badge tone={varianceTone(v, ai)} className="tabular">
                    {pts(v)}
                  </Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ObservationItem({ o, ai, canReview, onAccept, onReject }: { o: ObservationRow; ai: AiThreshold; canReview: { accept: boolean; reject: boolean }; onAccept: () => void; onReject: () => void }) {
  const L = useLabels();
  const where = [
    o.locationName,
    o.allocationLocationName !== null && o.allocationLocationName !== o.locationName ? `${L("allocation")} at ${o.allocationLocationName}` : null,
    o.activityId !== null && o.itemCode !== null ? `${L("activity")} ${o.activityWbs} ${o.activityName}` : null,
    o.layer ? L(o.layer) : null,
    // A percent of a range says its stretch in the line below.
    o.percentOfRange ? null : observedRange(o),
    o.stage ? `${L("stage")}: ${L(o.stage)}` : null,
  ].filter(Boolean);
  const isOpen = o.status === "pending_review" || o.status === "shown";
  // Progress is recorded on allocations; an observation of an activity alone can only be rejected (shortcut 67).
  const activityOnly = o.allocationId === null;
  const effect = rangeEffect(o);
  return (
    <li className="py-4" aria-label={`${activityOnly ? `${L("activity")} ${o.activityWbs}` : o.itemCode} at ${o.locationName}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-medium">
              {activityOnly && <span className="text-muted">{L("activity")} </span>}
              {observedWork(o)}
            </p>
            <StatusBadge status={o.status} estimate={isEstimate(o)} />
            {o.stale && (
              <Badge tone="neutral" className="border border-line bg-white">
                Out of date
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-[0.8125rem] text-muted">{where.join(" · ")}</p>
          {activityOnly && isOpen && <p className="mt-1.5 text-[0.8125rem] text-muted">{activityOnlyNote(L)}</p>}
          {effect && (
            <p className="mt-1.5 text-[0.8125rem] text-muted">
              The AI sees {effect.range} <span className="font-medium text-ai">{effect.action === "add" ? "done" : "not done"}</span>; figures are for that stretch.
              {isOpen && !o.stale && <> {effect.agrees ? "The site's coverage already agrees." : <span className="font-medium text-ink">{effectSentence(effect)}.</span>}</>}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
            <span>
              Confidence <span className={cn("tabular font-medium", o.status === "pending_review" ? "text-warn" : "text-ink")}>{o.confidence.toFixed(2)}</span>
            </span>
            <span>
              {o.modelName} {o.modelVersion}
            </span>
            {o.captureDeviceId && (
              <span className="inline-flex items-center gap-1">
                <Camera className="size-3.5" /> {o.captureDeviceId}
              </span>
            )}
            <span>Captured {when(o.capturedAt)}</span>
            {o.evidence.map((e, i) => (
              <a key={i} href={e.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                {e.kind}
              </a>
            ))}
          </div>
          {o.note && <p className="mt-1.5 text-[0.8125rem] italic text-muted">"{o.note}"</p>}
          {o.status === "rejected" && (
            <p className="mt-1.5 text-[0.8125rem] text-muted">
              Rejected by {o.reviewer ?? "-"}: <span className="text-ink">{o.rejectReason}</span>
            </p>
          )}
          {o.status === "accepted" && <p className="mt-1.5 text-[0.8125rem] text-muted">Accepted by {o.reviewer ?? "-"}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-5">
          <Figure label="Reported" value={o.reportedPercent === null ? "-" : formatPercent(o.reportedPercent)} />
          <Figure label="AI" value={formatPercent(o.estimatedPercent)} className="text-ai" />
          {isOpen && (
            <span className="w-24 text-right">
              {o.variance !== null && (
                <Badge tone={varianceTone(o.variance, ai)} className="tabular">
                  {pts(o.variance)}
                </Badge>
              )}
            </span>
          )}
          {isOpen && (canReview.accept || canReview.reject) && (
            <div className="flex gap-2">
              {canReview.accept && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={onAccept}
                  disabled={o.stale || activityOnly}
                  title={
                    activityOnly
                      ? activityOnlyNote(L)
                      : o.stale
                        ? "Progress was recorded after this was captured, or a newer observation exists. Reject it as out of date."
                        : undefined
                  }
                >
                  <Check className="size-4" /> Accept
                </Button>
              )}
              {canReview.reject && (
                <Button size="sm" onClick={onReject}>
                  <X className="size-4" /> Reject
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="w-20 text-right">
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("tabular text-lg font-semibold", className)}>{value}</p>
    </div>
  );
}

/** "Accepting adds coverage 1+000 to 1+500" or "... removes ...". */
const effectSentence = (e: NonNullable<ReturnType<typeof rangeEffect>>) => `Accepting ${e.action === "add" ? "adds" : "removes"} coverage ${e.range}`;

/** Why an observation of an activity alone cannot be accepted (shortcut 67). */
const activityOnlyNote = (L: ReturnType<typeof useLabels>) =>
  `This observes the ${inSentence(L("activity"))}, not its work, so it cannot be accepted. Record progress on the work, or reject it.`;

function StatusBadge({ status, estimate }: { status: ObservationRow["status"]; estimate: boolean }) {
  if (status === "pending_review") return <Badge tone="warn">Low confidence</Badge>;
  // Only a percent of an allocation is the AI estimate next to the site's figure; not of an activity, nor of a range.
  if (status === "shown") return <Badge tone="ai">{estimate ? "Shown as estimate" : "High confidence"}</Badge>;
  if (status === "accepted") return <Badge tone="ok">Accepted</Badge>;
  return <Badge tone="neutral">Rejected</Badge>;
}

function AcceptModal({ projectId, o, onClose, onDone }: { projectId: string; o: ObservationRow; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const effect = rangeEffect(o);
  const accept = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/observations/${o.id}/accept`),
    onSuccess: async () => {
      toast(
        "ok",
        effect
          ? effect.agrees
            ? `Accepted: the site already reports ${effect.range} as ${effect.action === "add" ? "done" : "not done"}`
            : `Accepted: coverage ${effect.action === "add" ? "added" : "removed"} ${effect.range}`
          : `Accepted: ${o.itemCode} at ${o.allocationLocationName ?? o.locationName} is now ${formatPercent(o.estimatedPercent)}`,
      );
      onClose();
      await onDone();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Accept ${inSentence(L("observation"))}`}
      subtitle={`${observedWork(o)} at ${o.allocationLocationName ?? o.locationName}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={accept.isPending} onClick={() => accept.mutate()}>
            {effect && !effect.agrees ? `Accept and ${effect.action} coverage` : "Accept and record progress"}
          </Button>
        </>
      }
    >
      {effect ? (
        <>
          <p className="text-[0.9375rem]">
            {effect.agrees ? (
              <>
                The AI sees {effect.range} {effect.action === "add" ? "done" : "not done"}, and the site's coverage already agrees, so accepting records nothing.
              </>
            ) : (
              <>
                <b>{effectSentence(effect)}</b>
                {o.layer ? ` (${L(o.layer)})` : ""}: the site has <b className="tabular">{formatPercent(o.reportedPercent ?? 0)}</b> of it covered, the AI sees it{" "}
                <b className="text-ai">{effect.action === "add" ? "done" : "not done"}</b>.
              </>
            )}
          </p>
          {!effect.agrees && (
            <p className="mt-3 text-sm text-muted">
              A new {inSentence(L("progress_entry"))} is added with source "{L("ai_accepted")}", and its quantity follows the covered length. Earlier entries are kept
              {effect.action === "remove" ? "; this one is a range correction whose note names this observation" : ""}.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="text-[0.9375rem]">
            Progress moves from <b className="tabular">{formatPercent(o.reportedPercent ?? 0)}</b> (reported) to <b className="tabular text-ai">{formatPercent(o.estimatedPercent)}</b> (AI).
          </p>
          <p className="mt-3 text-sm text-muted">
            A new {inSentence(L("progress_entry"))} is added with source "{L("ai_accepted")}". Earlier entries are kept{o.estimatedPercent < (o.reportedPercent ?? 0) ? "; this one is a correction downwards" : ""}.
          </p>
        </>
      )}
    </Modal>
  );
}

function RejectModal({ projectId, o, onClose, onDone }: { projectId: string; o: ObservationRow; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const reject = useMutation({
    mutationFn: () => api.post(`/projects/${projectId}/observations/${o.id}/reject`, { reason }),
    onSuccess: async () => {
      toast("ok", "Rejected. The reason goes back to Photon.");
      onClose();
      await onDone();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Reject ${inSentence(L("observation"))}`}
      subtitle={`${observedWork(o)} at ${o.locationName}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={reject.isPending} disabled={reason.trim().length < 3} onClick={() => reject.mutate()}>
            Reject
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim().length >= 3) reject.mutate();
        }}
      >
        <Field label="Reason" hint="For example: the camera saw a different place, the work is hidden, or it is out of date.">
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </Field>
      </form>
    </Modal>
  );
}
