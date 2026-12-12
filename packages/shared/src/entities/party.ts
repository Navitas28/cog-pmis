import { defineEntity } from "./definition.js";

/** The roles a party can hold (domain model 6); keys are label keys. */
export const PARTY_ROLES = ["own", "customer", "vendor", "subcontractor", "consultant"] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];

/** A party (domain model 6): any organisation the tenant deals with. Shared by every project of the tenant. */
export const PARTY_DEFINITION = defineEntity({
  key: "party",
  labelKey: "party",
  title: "{party:many}",
  fileName: "parties",
  module: "projects",
  scope: "tenant",
  businessKey: ["name"],
  search: ["name", "taxId"],
  customFields: null,
  fields: [
    { key: "name", label: "Name", type: "text", source: "input", required: true, validation: { maxLength: 200 }, width: 40, aliases: ["party", "party name", "company", "company name", "organisation"], help: "A re-import updates the {party} with the same name" },
    { key: "roles", label: "{role:many}", type: "enum_list", allowed: PARTY_ROLES, source: "input", width: 28, aliases: ["roles", "role", "type"] },
    { key: "taxId", label: "Tax id", type: "text", source: "input", validation: { maxLength: 30 }, width: 20, aliases: ["gstin", "gst", "gst no", "pan", "tax number"] },
  ],
});
