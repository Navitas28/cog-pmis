import { ACTIVITY_DEFINITION } from "./activity.js";
import { ALLOCATION_DEFINITION } from "./allocation.js";
import { BOQ_ITEM_DEFINITION } from "./boq-item.js";
import type { EntityDefinition, EntityKey } from "./definition.js";
import { LOCATION_NODE_DEFINITION } from "./location-node.js";
import { PARTY_DEFINITION } from "./party.js";

export * from "./definition.js";
export { ACTIVITY_DEFINITION, ALLOCATION_DEFINITION, BOQ_ITEM_DEFINITION, LOCATION_NODE_DEFINITION, PARTY_DEFINITION };
export { SNAG_EXPORT_DEFINITION } from "./snag.js";
export { PARTY_ROLES, type PartyRole } from "./party.js";

/** Every entity definition, by key. */
export const ENTITY_DEFINITIONS: Record<EntityKey, EntityDefinition> = {
  boq_item: BOQ_ITEM_DEFINITION,
  allocation: ALLOCATION_DEFINITION,
  activity: ACTIVITY_DEFINITION,
  location_node: LOCATION_NODE_DEFINITION,
  party: PARTY_DEFINITION,
};
