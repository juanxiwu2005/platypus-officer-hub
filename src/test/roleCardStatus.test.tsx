import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { RoleCard, roleStatus } from "../components/SettingsForms"
import { managedByLine } from "../components/settings/ManagedBy"
import { base, withFormer, withIncoming, withVicePresident } from "./roleViewsFixtures"

afterEach(cleanup)

describe("RoleCard by status", () => {
  it("names a current role with who it reports to and its duties", () => {
    render(<RoleCard state={base()} personId="maya" />)
    expect(screen.getByTestId("role-card").dataset.status).toBe("current")
    expect(screen.getByTestId("role-card").textContent).toContain("Treasurer · reports to President")
  })

  it("an incoming officer's card says from when the role is theirs (the end of the handoff season)", () => {
    const s = withIncoming(base())
    render(<RoleCard state={s} personId="riley" />)
    expect(screen.getByTestId("role-card").dataset.status).toBe("incoming")
    expect(screen.getByTestId("role-card").textContent).toContain("Incoming Treasurer · from Wed, Nov 25 · reports to President")
    // Without a season end there is no date to show.
    expect(roleStatus({ ...s, handoff: null }, "riley")!.line).toBe("Incoming Treasurer")
  })

  it("a former officer's card says until when, without the duties they no longer have", () => {
    render(<RoleCard state={withFormer(base())} personId="casey" />)
    expect(screen.getByTestId("role-card").textContent).toBe("Former Secretary · until Tue, Oct 20")
  })
})

describe("Managed by", () => {
  it("names the people in the seats that manage a section", () => {
    expect(managedByLine(base("sam"), "roles.edit")).toBe("Managed by Alex Rivera (President).")
    expect(managedByLine(withVicePresident(base("sam")), "club.edit")).toBe("Managed by Alex Rivera (President) and Jordan Patel (Vice President).")
    expect(managedByLine(withVicePresident(base("jordan")), "roles.setFunction")).toBe("Managed by Alex Rivera (President).")
    expect(managedByLine(base("alex"), "roles.edit")).toBeNull()
  })

  it("keeps the current-officers reason for incoming and former officers", () => {
    expect(managedByLine(withIncoming(base("riley")), "roles.edit")).toBe("Only current officers can change roles and the officer directory.")
    expect(managedByLine(withFormer(base("casey")), "club.edit")).toBe("Only current officers can change the club's details.")
  })
})
