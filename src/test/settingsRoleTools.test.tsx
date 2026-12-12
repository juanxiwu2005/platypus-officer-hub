import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import PeopleSettings from "../components/settings/PeopleSettings"
import { base, show } from "./roleViewsFixtures"

describe("Settings › People & teams: role tools", () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it("keeps Change this role and Starter questions hidden from the president, including for newly added roles", () => {
    show(base(), <PeopleSettings />)
    fireEvent.click(screen.getByRole("button", { name: "President, Alex Rivera" }))
    const inspector = () => within(screen.getByTestId("roles-inspector"))
    expect(inspector().queryByTestId("role-changes")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "+ Role" }))
    expect(inspector().getByRole("heading", { name: "New role" })).toBeTruthy()
    expect(inspector().queryByTestId("role-starter")).toBeNull()
    expect(inspector().queryByTestId("role-changes")).toBeNull()
  })
})
