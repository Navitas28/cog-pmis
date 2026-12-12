import { AllCommunityModule, ModuleRegistry, themeQuartz } from "ag-grid-community";

// AG Grid Community only: no Enterprise licence (backlog F2, ADR 0001 addendum).
ModuleRegistry.registerModules([AllCommunityModule]);

/** The look of every data grid: the app's violet accent on white, quiet borders. */
export const gridTheme = themeQuartz.withParams({
  accentColor: "#5b50e8",
  fontFamily: "inherit",
  fontSize: 13,
  headerFontSize: 12,
  headerFontWeight: 600,
  headerBackgroundColor: "#fafafc",
  headerTextColor: "#616a7a",
  borderColor: "#e6e8ee",
  rowBorder: { color: "#eef0f4" },
  wrapperBorderRadius: 12,
  rowHeight: 36,
  headerHeight: 36,
  selectedRowBackgroundColor: "#f1f0fe",
  rowHoverColor: "#fafaff",
  cellHorizontalPadding: 12,
});
