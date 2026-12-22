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
    {
      key: "taxId",
      label: "GSTIN",
      type: "text",
      source: "input",
      validation: { maxLength: 30 },
      width: 20,
      // "Tax id" is the old header of this column, kept so files exported before it was renamed still import.
      aliases: ["gstin", "gst", "gst no", "gst number", "gst registration number", "tax id", "tax number"],
      help: "Optional. The 15-character GSTIN, not a PAN. Legal name, trade name, address, state and GST status are filled from the GST records when the lookup is set up",
    },
    // The next five fields are filled by the GST lookup, so the template asks for the name, roles and GSTIN only (importHidden); a file that has these columns is still read.
    { key: "legalName", label: "Legal name", type: "text", source: "input", validation: { maxLength: 200 }, width: 32, aliases: ["legal name of business", "registered name"], importHidden: true, lookedUp: true },
    { key: "tradeName", label: "Trade name", type: "text", source: "input", validation: { maxLength: 200 }, width: 28, aliases: ["trade name", "business name"], importHidden: true, lookedUp: true },
    { key: "address", label: "Address", type: "text", source: "input", validation: { maxLength: 500 }, width: 40, aliases: ["principal address", "registered address", "business address"], importHidden: true, lookedUp: true },
    { key: "state", label: "State", type: "text", source: "input", validation: { maxLength: 60 }, width: 20, aliases: ["place of supply", "gst state"], importHidden: true, lookedUp: true },
    // gstProblem is what is wrong with the GSTIN (not found, cancelled, ...). Only the import's prepare step writes it: a column of that name in a file is dropped there. Never exported.
    { key: "gstProblem", label: "GST problem", type: "text", source: "input", validation: { maxLength: 200 }, importHidden: true, exported: false },
    { key: "gstStatus", label: "GST status", type: "text", source: "input", validation: { maxLength: 40 }, width: 16, aliases: ["gstin status", "registration status"], importHidden: true, lookedUp: true },
  ],
});
