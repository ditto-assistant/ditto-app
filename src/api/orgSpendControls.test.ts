import { describe, expect, it } from "vitest"
import { OrgSpendControlsSchema } from "./orgSpendControls"
const controls = {
  ownerFunded: true,
  ownerUID: "owner",
  periodStart: "2026-10-01",
  periodEnd: "2026-11-01",
  orgLimitCreditUnits: 1,
  defaultMemberLimitCreditUnits: 1,
  usedCreditUnits: 1.5,
  reservedCreditUnits: 0.25,
  remainingCreditUnits: -0.75,
  members: [
    {
      userUID: "member",
      limitCreditUnits: 1,
      usedCreditUnits: 1.5,
      reservedCreditUnits: 0.25,
      remainingCreditUnits: -0.75,
      override: true,
    },
  ],
}
describe("org spend-control wire amounts", () => {
  it("accepts fractional metered usage and negative remaining allowance", () => {
    expect(OrgSpendControlsSchema.parse(controls)).toEqual(controls)
  })
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects configured org/member limits %s",
    (value) => {
      expect(
        OrgSpendControlsSchema.safeParse({
          ...controls,
          orgLimitCreditUnits: value,
        }).success
      ).toBe(false)
      expect(
        OrgSpendControlsSchema.safeParse({
          ...controls,
          members: [{ ...controls.members[0], limitCreditUnits: value }],
        }).success
      ).toBe(false)
    }
  )
})
