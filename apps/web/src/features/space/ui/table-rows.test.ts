import { describe, expect, it } from "vitest";
import { buildingModel } from "../fixtures";
import { spaceTableRows } from "./table-rows";

const settings = { statusDelayedPts: 5, aiVarianceThresholdPts: 10 };

describe("spaceTableRows", () => {
  it("names each row's parent, so floors of the same name in two towers read apart once sorted", () => {
    const tower = buildingModel.nodes.find((n) => n.nodeType === "tower")!;
    const floor = buildingModel.nodes.find((n) => n.parentId === tower.id)!;
    const tower2 = { ...tower, id: "00000000-0000-4000-8000-0000000000f2", name: "Tower 2" };
    const floor2 = { ...floor, id: "00000000-0000-4000-8000-0000000000f3", parentId: tower2.id };
    const rows = spaceTableRows({ ...buildingModel, nodes: [...buildingModel.nodes, tower2, floor2] }, null, [], settings);

    const namesakes = rows.filter((r) => r.name === floor.name);
    expect(namesakes.map((r) => r.parent)).toEqual(["Tower 1", "Tower 2"]);
    expect(rows.find((r) => r.nodeType === "site")!.parent).toBeNull();
  });
});
