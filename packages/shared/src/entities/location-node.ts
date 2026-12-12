import { SIDES } from "../contracts.js";
import { defineEntity } from "./definition.js";

/**
 * A location node (domain model 8): a level of the project's location tree, of a node type from the vertical pack.
 * Linear nodes carry a chainage range. The parent is named by its code.
 */
export const LOCATION_NODE_DEFINITION = defineEntity({
  key: "location_node",
  labelKey: "location",
  title: "{location:many}",
  fileName: "locations",
  module: "locations",
  scope: "project",
  businessKey: ["code"],
  tree: { depthField: "depth", leafField: "isLeaf", indentField: "name" },
  search: ["code", "name"],
  // Location nodes keep extra attributes in their attrs column.
  customFields: { storage: "attrs" },
  fields: [
    { key: "code", label: "Code", type: "text", source: "input", required: true, validation: { maxLength: 60 }, width: 14, aliases: ["node code", "location code"], help: "Unique in the {project}" },
    { key: "name", label: "{location}", type: "text", source: "input", required: true, validation: { maxLength: 200 }, width: 32, aliases: ["name", "location name"] },
    { key: "nodeType", label: "Type", type: "enum", allowed: { from: "node_types" }, source: "input", required: true, width: 14, aliases: ["node type", "location type", "level"] },
    { key: "parentCode", label: "Parent code", type: "text", source: "input", references: { entity: "location_node", field: "code" }, width: 14, aliases: ["parent"], help: "Empty for the top {location}" },
    { key: "fromChainage", label: "From {chainage}", type: "quantity", unit: "metre", source: "input", validation: { min: 0 }, width: 14, help: "Linear {location:many} only" },
    { key: "toChainage", label: "To {chainage}", type: "quantity", unit: "metre", source: "input", validation: { min: 0 }, width: 14, help: "Linear {location:many} only" },
    { key: "side", label: "Side", type: "enum", allowed: SIDES, source: "input", width: 8 },
    { key: "allocationCount", label: "{allocation:many}", type: "integer", source: "system", width: 12 },
    { key: "depth", label: "Level", type: "integer", source: "system", exported: false },
    { key: "isLeaf", label: "Leaf", type: "boolean", source: "system", exported: false },
  ],
});
