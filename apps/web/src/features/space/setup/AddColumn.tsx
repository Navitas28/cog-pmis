import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getPack, type SpaceModel } from "@pmis/shared";
import { useState } from "react";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useProject } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import { spaceKeys } from "../hooks/useSpace";

/** The most levels one new column takes here: more are added on the locations page. */
const MAX_UPPER = 60;

/**
 * Creates a column of the model with its levels from the drawing screen (docs/plans/drawing-driven-3d.md section 3:
 * "picks or creates its tower"). The level at ground and the numbered ones come from the vertical pack, and the server
 * numbers the codes. Basements and other special levels are added on the locations page.
 */
export function AddColumn({ projectId, model }: { projectId: string; model: SpaceModel }) {
  const L = useLabels();
  const qc = useQueryClient();
  const { can } = useAccess();
  const project = useProject();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [upper, setUpper] = useState("4");
  // What a try that failed part way already made, so the next one continues and does not add a second column.
  const [made, setMade] = useState<{ columnId: string; levels: number } | null>(null);
  const space = model.space.kind === "stack" ? model.space : null;
  const pack = project.data ? getPack(project.data.vertical) : null;
  const parents = space && pack ? model.nodes.filter((n) => pack.nodeTypes.find((t) => t.key === n.nodeType)?.children.includes(space.column)) : [];
  // Beside the columns already there, else under the lowest place in the tree that takes one.
  const parent = model.nodes.find((n) => n.id === model.nodes.find((c) => c.nodeType === space?.column)?.parentId) ?? parents[parents.length - 1];
  const numbered = (pack?.nodeTypes.find((t) => t.key === space?.level)?.words?.levels ?? []).filter((l) => l.number !== undefined).sort((a, b) => a.number! - b.number!);
  const count = Number(upper);
  const valid = !!name.trim() && Number.isInteger(count) && count >= 0 && count <= MAX_UPPER;

  const create = useMutation({
    mutationFn: async () => {
      const at = `/projects/${projectId}/locations`;
      let done = made ?? { columnId: (await api.post<{ id: string }>(at, { parentId: parent!.id, nodeType: space!.column, name: name.trim() })).id, levels: 0 };
      setMade(done);
      // One at a time: each takes the next code and place in the order.
      for (const level of numbered.slice(done.levels, count + 1)) {
        await api.post(at, { parentId: done.columnId, nodeType: space!.level, name: level.name });
        done = { ...done, levels: done.levels + 1 };
        setMade(done);
      }
    },
    onSuccess: () => {
      setMade(null);
      setOpen(false);
      setName("");
    },
    // A level that failed leaves the column and the ones before it, so the screen is refreshed either way.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: spaceKeys.model(projectId) }), qc.invalidateQueries({ queryKey: ["locations", projectId] })]),
  });

  if (!space || !parent || !numbered.length || !can("locations", "create")) return null;
  const column = inSentence(L(space.column));
  if (!open) {
    return (
      <Button size="sm" onClick={() => setOpen(true)}>
        New {column}
      </Button>
    );
  }
  return (
    <fieldset className="space-y-2 rounded-lg border border-line p-2">
      <legend className="px-1 text-xs font-medium">New {column}</legend>
      <Field label="Name">
        <Input aria-label="Name" value={name} maxLength={200} disabled={!!made} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={`${L(space.level, "many")} above ${numbered[0]!.name.toLowerCase()}`}>
        <Input aria-label={`Number of ${inSentence(L(space.level, "many"))}`} type="number" min={0} max={MAX_UPPER} value={upper} onChange={(e) => setUpper(e.target.value)} />
      </Field>
      {create.error && <ErrorNote compact error={create.error.message} />}
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>
          Add
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setMade(null);
            setOpen(false);
          }}
        >
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}
