import * as RSelect from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  /** Second line or trailing note, for example a project code or a status. */
  hint?: ReactNode;
  icon?: ReactNode;
}

/**
 * Styled single-choice picker for navigation and filters (project switcher, period, cash flow basis).
 * Built on Radix Select, so it keeps listbox keyboard and screen-reader behaviour. Form fields keep `Select`.
 */
export function Dropdown<T extends string>({
  value,
  onChange,
  options,
  placeholder = "Choose",
  ariaLabel,
  className,
  size = "md",
}: {
  value: T | null;
  onChange: (v: T) => void;
  options: readonly DropdownOption<T>[];
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  size?: "md" | "lg";
}) {
  const selected = options.find((o) => o.value === value);
  return (
    <RSelect.Root value={value ?? undefined} onValueChange={(v) => onChange(v as T)}>
      <RSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          "group inline-flex w-full items-center gap-2 rounded-xl border border-line bg-white pl-3.5 pr-3 text-left text-[0.9375rem] font-medium text-ink transition-colors",
          "hover:border-slate-300 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 data-[state=open]:border-brand-500 data-[state=open]:ring-3 data-[state=open]:ring-brand-100",
          size === "lg" ? "h-11" : "h-10",
          className,
        )}
      >
        {selected?.icon && <span className="shrink-0 text-brand-600">{selected.icon}</span>}
        <span className={cn("min-w-0 flex-1 truncate", !selected && "font-normal text-slate-400")}>
          <RSelect.Value placeholder={placeholder}>{selected?.label}</RSelect.Value>
        </span>
        <RSelect.Icon asChild>
          <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-data-[state=open]:rotate-180" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-[min(24rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-line bg-white shadow-lg shadow-slate-900/5"
        >
          <RSelect.Viewport className="p-1.5">
            {options.map((o) => (
              <RSelect.Item
                key={o.value}
                value={o.value}
                className="relative flex cursor-pointer select-none items-center gap-3 rounded-lg py-2 pl-3 pr-9 text-[0.9375rem] text-ink outline-none data-[highlighted]:bg-brand-50 data-[state=checked]:font-medium data-[state=checked]:text-brand-700"
              >
                {o.icon && <span className="shrink-0 text-brand-600">{o.icon}</span>}
                <span className="min-w-0 flex-1">
                  <RSelect.ItemText>{o.label}</RSelect.ItemText>
                  {o.hint && <span className="block truncate text-[0.8125rem] font-normal text-muted">{o.hint}</span>}
                </span>
                <RSelect.ItemIndicator className="absolute right-3">
                  <Check className="size-4 text-brand-600" />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}
