import { categoriesOf, type StageDef, VERTICAL_KEYS, VERTICAL_PACKS, type VerticalKey } from "@pmis/shared";
import { Info } from "lucide-react";
import { Page } from "@/components/Page";
import { VerticalIcon } from "@/components/AppShell";
import { Badge, Card, CardBody, CardHeader } from "@/components/ui";
import { inSentence, LabelScope, useLabels } from "@/lib/labels";
import { SettingsTabs } from "./SettingsTabs";

/** A weight (0-1) as a whole percent. Weights are configuration, not money, so a float is fine here. */
const percent = (weight: number) => `${Math.round(weight * 100)}%`;

/**
 * Progress stages section of the company settings (domain model 9.2, 12.3): per vertical, each item category with
 * its stages and their weights, and the list items without a category use. Read only: the lists are fixed in the
 * vertical packs for now (docs/shortcuts.md).
 */
export function ProgressStagesPage() {
  const L = useLabels();
  return (
    <Page
      title={`${L("tenant")} settings`}
      subtitle={`How progress is recorded by ${inSentence(L("stage"))}. The ${inSentence(L("category"))} of a ${inSentence(L("boq_item"))} picks its ${inSentence(L("stage", "many"))}; each ${inSentence(L("stage"))} counts for its weight of the work.`}
    >
      <SettingsTabs />
      {VERTICAL_KEYS.map((key) => (
        <LabelScope key={key} vertical={key}>
          <VerticalStages vertical={key} />
        </LabelScope>
      ))}
      <p className="flex items-start gap-2 px-1 text-[0.8125rem] text-muted">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          These lists come with the product and cannot be changed yet. Set the {inSentence(L("category"))} of each {inSentence(L("boq_item"))} on the {L("boq")} screen, or with a {L("category")} column when you import the {L("boq")}.
        </span>
      </p>
    </Page>
  );
}

function VerticalStages({ vertical }: { vertical: VerticalKey }) {
  const L = useLabels();
  const pack = VERTICAL_PACKS[vertical];
  const categories = categoriesOf(pack);
  const title = `${L(vertical)} ${inSentence(L("project", "many"))}`;
  const fallback = pack.stages.default!;
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-full bg-brand-100 text-brand-600">
              <VerticalIcon vertical={vertical} className="size-5" />
            </span>
            {title}
          </span>
        }
        subtitle={
          categories.length
            ? `${categories.length} ${inSentence(L("category", categories.length === 1 ? "one" : "many"))}, and the ${inSentence(L("stage", "many"))} of ${inSentence(L("boq_item", "many"))} without one.`
            : `No ${inSentence(L("category", "many"))} yet: every ${inSentence(L("boq_item"))} uses the same ${inSentence(L("stage", "many"))}.`
        }
      />
      <CardBody className="pt-2">
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-sm" aria-label={`${title}: ${inSentence(L("stage", "many"))} by ${inSentence(L("category"))}`}>
            <thead>
              <tr className="border-b border-line bg-[#fafafc] text-left text-[0.8125rem] text-muted">
                <th scope="col" className="w-56 px-5 py-2.5 font-semibold">
                  {L("category")}
                </th>
                <th scope="col" className="px-5 py-2.5 font-semibold">
                  {L("stage", "many")} and weights
                </th>
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <StageRow key={c} name={L(c)} stages={pack.stages[c]!} />
              ))}
              <StageRow name="None" note={categories.length ? `${L("boq_item", "many")} without a ${inSentence(L("category"))}` : `Every ${inSentence(L("boq_item"))}`} stages={fallback} muted />
            </tbody>
          </table>
        </div>
      </CardBody>
    </Card>
  );
}

/** One category: its name, a bar with a segment per stage as wide as its weight, and the stages in order. */
function StageRow({ name, note, stages, muted }: { name: string; note?: string; stages: StageDef[]; muted?: boolean }) {
  const L = useLabels();
  return (
    <tr aria-label={name} className="border-b border-line align-top last:border-b-0">
      <th scope="row" className="px-5 py-4 text-left font-medium text-ink">
        <span className="flex flex-wrap items-center gap-2">
          {name}
          {muted && <Badge tone="neutral">Default</Badge>}
        </span>
        {note && <span className="mt-1 block text-[0.8125rem] font-normal text-muted">{note}</span>}
      </th>
      <td className="px-5 py-4">
        <div className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {stages.map((s) => (
            <span key={s.key} className={muted ? "bg-brand-200" : "bg-brand-600"} style={{ flexGrow: s.weight, flexBasis: 0 }} title={`${L(s.key)} ${percent(s.weight)}`} />
          ))}
        </div>
        <ol className="mt-3 flex flex-wrap gap-2" aria-label={`${name} ${inSentence(L("stage", "many"))}`}>
          {stages.map((s, i) => (
            <li key={s.key} aria-label={`${L(s.key)} ${percent(s.weight)}`} className="inline-flex items-center gap-2 rounded-full border border-line bg-white py-1 pr-3 pl-1 text-[0.8125rem]">
              <span className="tabular grid size-5 place-items-center rounded-full bg-brand-50 text-[0.6875rem] font-semibold text-brand-700">{i + 1}</span>
              <span className="text-ink">{L(s.key)}</span>
              <span className="tabular font-semibold text-brand-700">{percent(s.weight)}</span>
            </li>
          ))}
        </ol>
      </td>
    </tr>
  );
}
