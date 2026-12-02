// What a company does, as onboarding offers it and the profile stores it
// (profiles.services holds these labels). The general choices come first,
// so a general contractor, a remodeler or a handyman finds a fit, and
// Other closes the list for everyone else (first-impression-12).
//
// Settings keeps its own copy of this list (SERVICES in
// src/screens/Settings.tsx) and drops any stored label it does not know;
// trades.test.ts holds the two together.

export const TRADES = [
  'General contracting',
  'Remodeling',
  'Handyman',
  'Concrete',
  'Framing',
  'Roofing',
  'Electrical',
  'Plumbing',
  'HVAC',
  'Drywall',
  'Paint',
  'Tile',
  'Landscaping',
  'Excavation',
  'Insulation',
  'Other'
] as const

export type Trade = (typeof TRADES)[number]
