import { describe, expect, it } from "vitest";
import { mapGstDetails } from "./gst-details";

/** The shape of a real getGSTDetailsUsingGST answer's `data` (18 December 2026), shortened: one registration in a list. */
const REAL = [
  {
    stateJurisdiction: "CHANDRAPUR_502",
    legalName: "ULTRATECH CEMENT LIMITED",
    tradeName: "ULTRATECH CEMENT LIMITED",
    status: "Active",
    gstNumber: "27AAACL6442L1ZA",
    additionalAddress: [{ address: { street: "MAUDA RAMTEK STATE HIGHWAY", pincode: "441106", stateCode: "Maharashtra" }, nature: "Factory / Manufacturing" }],
    principalAddress: {
      address: { buildingName: "", street: "Gadhandur Tah. Korpana, Awarpur", location: "Avarpur", buildingNumber: "ULTRATECH CEMENT LTD,Awarpur Cement Works", district: "Chandrapur", locality: "", pincode: "442917", landMark: "", stateCode: "Maharashtra", floorNumber: "", landmark: "79.130188" },
      nature: "Factory / Manufacturing",
    },
  },
];

describe("mapGstDetails", () => {
  it("reads the provider's answer: the list's one registration, its principal address and its state", () => {
    expect(mapGstDetails(REAL, "27AAACL6442L1ZA")).toEqual({
      legalName: "ULTRATECH CEMENT LIMITED",
      tradeName: "ULTRATECH CEMENT LIMITED",
      address: "ULTRATECH CEMENT LTD,Awarpur Cement Works, Gadhandur Tah. Korpana, Awarpur, Avarpur, Chandrapur, Maharashtra, 442917",
      state: "Maharashtra",
      status: "Active",
    });
  });

  it("takes the state from the GSTIN when the answer gives none, and accepts a single object", () => {
    const d = mapGstDetails({ legalName: "Beta Steel", status: "Cancelled" }, "29AAACA0001A1Z5");
    expect(d).toEqual({ legalName: "Beta Steel", tradeName: null, address: null, state: "Karnataka", status: "Cancelled" });
  });

  it("gives nothing for an answer with no name, so nothing wrong is stored", () => {
    expect(mapGstDetails([], "27AAPFU0939F1ZV")).toBeNull();
    expect(mapGstDetails({ message: "ok" }, "27AAPFU0939F1ZV")).toBeNull();
    expect(mapGstDetails(null, "27AAPFU0939F1ZV")).toBeNull();
  });
});
