import { randomUUID } from "node:crypto";

/** ltree label for an id. Labels allow only letters, digits and underscore. */
export const ltreeLabel = (id: string) => id.replace(/-/g, "");

/** Materialised path for a node given its parent's path. */
export const childPath = (parentPath: string | null | undefined, id: string) =>
  parentPath ? `${parentPath}.${ltreeLabel(id)}` : ltreeLabel(id);

export const newId = () => randomUUID();
