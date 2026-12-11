/** Progress colour scale shared by the stack view and the map: lavender (just started) to violet (done). */
const STEPS = [
  { upTo: 0, color: "#eef0f4", label: "Not started" },
  { upTo: 25, color: "#dcd9fc", label: "1-25%" },
  { upTo: 50, color: "#b9b3f6", label: "26-50%" },
  { upTo: 75, color: "#8f87ee", label: "51-75%" },
  { upTo: 99.99, color: "#6a60ee", label: "76-99%" },
  { upTo: 100, color: "#4a3fd6", label: "Done" },
];

export const NO_WORK_COLOR = "#f8fafc";

export function progressColor(percent: number | null): string {
  if (percent === null) return NO_WORK_COLOR;
  return (STEPS.find((s) => percent <= s.upTo) ?? STEPS.at(-1)!).color;
}

export const PROGRESS_LEGEND = STEPS.map((s) => ({ color: s.color, label: s.label }));
