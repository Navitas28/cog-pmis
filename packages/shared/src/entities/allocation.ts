import { SIDES } from "../contracts.js";
import { defineEntity, product } from "./definition.js";

/**
 * An allocation: a leaf BOQ item placed at a location, optionally over a chainage range, side and layer (domain model
 * 10.4). It names its item and location by code. One item may sit at one location several times (per layer or range),
 * so the business key is all of them together.
 */
export const ALLOCATION_DEFINITION = defineEntity({
  key: "allocation",
  labelKey: "allocation",
  title: "{allocation:many}",
  fileName: "allocations",
  module: "boq",
  scope: "project",
  businessKey: ["itemCode", "locationCode", "layer", "fromChainage", "toChainage", "side"],
  search: ["itemCode", "itemName", "locationCode", "locationName"],
  customFields: null,
  fields: [
    { key: "itemCode", label: "{boq_item} code", type: "text", source: "input", required: true, references: { entity: "boq_item", field: "code" }, width: 12, aliases: ["item code", "item no", "code"], help: "The code of a leaf {boq_item}" },
    { key: "itemName", label: "{boq_item}", type: "text", source: "system", width: 40 },
    { key: "locationCode", label: "{location} code", type: "text", source: "input", required: true, references: { entity: "location_node", field: "code" }, width: 14, aliases: ["location", "node code"], help: "The code of a {location}" },
    { key: "locationName", label: "{location}", type: "text", source: "system", width: 24 },
    { key: "nodeType", label: "{location} type", type: "enum", allowed: { from: "node_types" }, source: "system", width: 14 },
    { key: "quantity", label: "Quantity", type: "quantity", unit: { field: "unit" }, source: "input", required: true, validation: { positive: true }, width: 14, aliases: ["qty"] },
    { key: "unit", label: "Unit", type: "text", source: "system", width: 8 },
    { key: "fromChainage", label: "From {chainage}", type: "quantity", unit: "metre", source: "input", validation: { min: 0 }, width: 14, help: "Linear work only" },
    { key: "toChainage", label: "To {chainage}", type: "quantity", unit: "metre", source: "input", validation: { min: 0 }, width: 14, help: "Linear work only" },
    { key: "side", label: "Side", type: "enum", allowed: SIDES, source: "input", width: 8 },
    { key: "layer", label: "{layer}", type: "enum", allowed: { from: "layers" }, source: "input", width: 10 },
    { key: "rate", label: "Rate", type: "money", unit: "currency", source: "system", sensitivity: "contract_money", width: 14 },
    {
      key: "amount",
      label: "Amount",
      type: "money",
      unit: "currency",
      source: "computed",
      computed: { formula: "Quantity x rate", inputs: ["quantity", "rate"], compute: (r) => product(r.quantity, r.rate ?? "0") },
      sensitivity: "contract_money",
      width: 18,
    },
    { key: "doneQuantity", label: "Done", type: "quantity", unit: { field: "unit" }, source: "system", width: 14 },
  ],
});
