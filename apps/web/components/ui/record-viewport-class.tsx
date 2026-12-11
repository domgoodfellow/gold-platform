"use client"

import * as React from "react"
import { recordViewportClass } from "./sidebar-preferences"

/**
 * Records the viewport class on a page that draws no sidebar (the sign-in screens), so the first
 * workspace page after signing in is already rendered for this device: no expanded sidebar that
 * collapses once the page loads on a tablet.
 */
export function RecordViewportClass() {
  React.useEffect(() => recordViewportClass(), [])
  return null
}
