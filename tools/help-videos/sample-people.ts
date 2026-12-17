/**
 * The invented names of the help videos' sample company (docs/video-series.md, section 8): its people, parties and,
 * for the rich sample company (rich-company-data.ts), its projects. Plain data, read by the recording and by the
 * script that builds the data off camera. Every name is fictional; emails are on the reserved example.com domain;
 * phone numbers are placeholders that never show on screen.
 */

export interface Person {
  name: string;
  email: string;
  phone: string;
  role: "admin" | "project_manager" | "site_engineer";
}

export const COMPANY = { code: "tarangini", name: "Tarangini Buildtech Pvt Ltd" };

export const PEOPLE = {
  director: { name: "Arjun Malhotra", email: "arjun.malhotra@example.com", phone: "+919000000141", role: "admin" },
  projectManager: { name: "Ritika Deshpande", email: "ritika.deshpande@example.com", phone: "+919000000142", role: "project_manager" },
  /** In the rich sample company only. */
  siteEngineer: { name: "Sandeep Kulkarni", email: "sandeep.kulkarni@example.com", phone: "+919000000143", role: "site_engineer" },
  /** A quantity surveyor with the project manager role, in the rich sample company only: prepares bills and submits the BOQ. */
  qs: { name: "Nandini Hegde", email: "nandini.hegde@example.com", phone: "+919000000144", role: "project_manager" },
  /** A customer party, made with the first project. */
  customer: "Neelvana Developers Pvt Ltd",
} as const satisfies Record<string, Person | string>;

/** The projects and parties of the rich sample company. */
export const RICH = {
  building: { code: "NR-01", name: "Neelvana Residency", city: "Bengaluru", customer: PEOPLE.customer },
  road: { code: "HLR-01", name: "Hemavati Link Road Widening, km 0 to 24", city: "Mysuru", customer: "Vrishabha Expressways Pvt Ltd" },
  vendor: "Trivikram Ready Mix",
  subcontractor: "Bhoomika Earthmovers",
  /** Portfolio groups: region, then city. */
  groups: { region: "Karnataka", buildingCity: "Bengaluru", roadCity: "Mysuru" },
} as const;

/**
 * The rich company is built with the demo seed's own builders (apps/api/src/db/seed), which write the demo company's
 * names into some texts. These pairs rename them, longest first, on every row of the sample company. A word on
 * FORBIDDEN still found afterwards fails the build, so a new name in the seed cannot slip into a video.
 */
export const RENAMES: ReadonlyArray<readonly [string, string]> = [
  ["Whitefield Residences", RICH.building.name],
  ["Whitefield Site", "Neelvana Site"],
  ["SDPL/WFR/SI-014", "NDPL/NR/SI-014"],
  ["WFR-MAIN", "NR-MAIN"],
  ["WFR-01", RICH.building.code],
  ["SH-17 Widening, km 0 to 24", RICH.road.name],
  ["SH-17 centreline", "Link road centreline"],
  ["KRDCL/SH17/SI-007", "VEPL/HLR/SI-007"],
  ["SH17-EPC", "HLR-EPC"],
  ["SH17-W", RICH.road.code],
  ["Bangalore", "Bengaluru"],
  ["Ravi Kumar", PEOPLE.siteEngineer.name],
  ["Ravi", PEOPLE.siteEngineer.name.split(" ")[0]!],
  ["Vikram Shetty", PEOPLE.projectManager.name],
  ["Vikram", PEOPLE.projectManager.name.split(" ")[0]!],
  ["Suresh Naik", "Manoj Pillai"],
  ["Mahesh Gowda", "Prakash Hiremath"],
  // The sample observation generator's model; a camera system names its model and version.
  ["photon-sample", "Photon site camera"],
  ["demo-1", "2.3"],
];

/** Words of the demo company that must never be in the sample company's data. */
export const FORBIDDEN = [
  "Navkar",
  "Whitefield",
  "Skyline",
  "Deccan",
  "SH-17",
  "SH17",
  "KRDCL",
  "SDPL",
  "WFR",
  "Bangalore",
  "Ravi",
  "Vikram",
  "Anita",
  "Meera",
  "Kavya",
  "Suresh",
  "Mahesh",
  "Shree",
  "Kaveri",
  "photon-sample",
  "demo-1",
  "\\.demo\\M",
];
