/**
 * Demo users, shared by the seed and the API and end-to-end test helpers.
 * Admins sign in with email and password; everyone signs in with a one-time code sent to their phone (ADR 0016).
 * The phone numbers are placeholders: demo tenants never get a real SMS, the code is shown on the login screen.
 * Use them only in demo tenants.
 */
export const DEMO_PASSWORD = "demo1234";

export interface DemoUser {
  email: string;
  name: string;
  /** Role key: a system role, or the seeded custom role planning_engineer (ADR 0019). */
  role: string;
  /** None for the second tenant's owner: that tenant is not a demo tenant, so a code would really be sent. */
  phone: string | null;
  tenant: "navkar" | "otherco";
  /** Key for the seed's membership and identity maps, when the role alone is not unique. */
  key?: string;
}

export const DEMO_USERS: DemoUser[] = [
  { email: "admin@navkar.demo", name: "Anita Rao", role: "admin", phone: "+919000000001", tenant: "navkar" },
  { email: "pm@navkar.demo", name: "Vikram Shetty", role: "project_manager", phone: "+919000000002", tenant: "navkar" },
  { email: "site@navkar.demo", name: "Ravi Kumar", role: "site_engineer", phone: "+919000000003", tenant: "navkar" },
  // Quantity surveyor with the project manager role on the building project: submits the BOQ for approval.
  { email: "qs@navkar.demo", name: "Meera Iyer", role: "project_manager", phone: "+919000000004", tenant: "navkar", key: "qs" },
  // Planning engineer on both projects: the custom role without money (ADR 0019).
  { email: "planner@navkar.demo", name: "Kavya Nair", role: "planning_engineer", phone: "+919000000005", tenant: "navkar", key: "planner" },
  { email: "owner@otherco.demo", name: "Other Owner", role: "admin", phone: null, tenant: "otherco" },
];

export function demoUser(email: string): DemoUser {
  const u = DEMO_USERS.find((x) => x.email === email);
  if (!u) throw new Error(`No demo user ${email}`);
  return u;
}
