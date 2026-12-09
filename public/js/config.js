// =====================================================================
// JunkHustle Instant Estimate – SETTINGS
// Every price, fee, item size, time rule, and city lives here.
// To change a price: edit the number, save, and push. Nothing else to touch.
// =====================================================================

export const CONFIG = {
  business: {
    name: "JunkHustle Junk Removal LLC",
    shortName: "JunkHustle",
    tagline: "We haul it. You're done.",
    phoneDisplay: "(561) 830-8800",
    phoneE164: "+15618308800",
    email: "junkhustlefl@gmail.com",
    website: "https://junkhustlefl.com",
    hours: "Open daily 7am–8pm",
    rating: "5.0",
    reviewCount: 94,
  },

  timeZone: "America/New_York",

  // One trailer holds this many cubic yards.
  trailerCubicYards: 14,
  // Inside size of the trailer (from the owner): 16 x 6 ft floor, 4 ft walls = 384 cu ft.
  trailerFeet: { length: 16, width: 6, wall: 4 },

  // Volume price tiers for ONE trailer. Volume is rounded UP to the next tier.
  // Includes labor, loading, hauling, and disposal.
  tiers: [
    { label: "Minimum load", cy: 1, price: 125 },
    { label: "1/8 trailer", cy: 1.75, price: 145 },
    { label: "1/4 trailer", cy: 3.5, price: 175 },
    { label: "3/8 trailer", cy: 5.25, price: 250 },
    { label: "1/2 trailer", cy: 7, price: 325 },
    { label: "5/8 trailer", cy: 8.75, price: 425 },
    { label: "3/4 trailer", cy: 10.5, price: 525 },
    { label: "7/8 trailer", cy: 12.25, price: 595 },
    { label: "Full trailer", cy: 14, price: 695 },
  ],

  // Construction debris (drywall, wood, loose concrete, dirt, rocks...).
  // If ANY is in the load, the WHOLE load price gets this markup.
  // Markup applies to the load price only, not to tire or access fees.
  construction: {
    markupLow: 0.5, // +50% on the low end
    markupHigh: 0.6, // +60% on the high end
  },

  // Tires: count toward volume AND add a per-tire fee.
  tires: {
    regular: { label: "Regular tire", labelLong: "Regular tire (sedan, SUV, pickup, trailer)", cy: 0.2, fee: 5, feeRim: 7 },
    semi: { label: "Semi truck tire or larger", labelLong: "Semi truck tire or larger", cy: 0.5, fee: 15, feeRim: 20 },
  },

  fees: {
    stairsPerFlight: 25, // per flight, one way
    maxFlights: 10,
    elevator: 80, // flat, replaces stairs fee
    longCarryLow: 25,
    longCarryHigh: 100,
    firstTimeDiscount: 25,
  },

  deposit: {
    over: 1500, // jobs over this amount (high end of estimate)
    percent: 20,
  },

  payment: ["Cash", "Card", "Zelle"],

  booking: {
    sameDayCutoffHour: 12, // before 12pm ET, today is allowed
    maxDaysAhead: 90,
    timeWindows: [
      { id: "morning", label: "Morning (7–11am)", endHour: 11 },
      { id: "midday", label: "Midday (11am–2pm)", endHour: 14 },
      { id: "afternoon", label: "Afternoon (2–5pm)", endHour: 17 },
      { id: "evening", label: "Evening (5–8pm)", endHour: 20 },
    ],
  },

  // Owner's item sizes in cubic yards (low / high). Used for the item list
  // AND given to the AI as its reference.
  items: [
    { id: "couch", name: "Couch / sofa", low: 2, high: 4 },
    { id: "sectional", name: "Sectional", low: 3, high: 5 },
    { id: "loveseat", name: "Loveseat or recliner", low: 1, high: 1 },
    { id: "twin_mattress", name: "Twin mattress", low: 0.5, high: 0.5 },
    { id: "full_mattress", name: "Full mattress", low: 0.75, high: 0.75 },
    { id: "queen_mattress", name: "Queen mattress", low: 1, high: 1 },
    { id: "king_mattress", name: "King mattress", low: 2, high: 2 },
    { id: "box_spring", name: "Box spring", low: 1, high: 1 },
    { id: "fridge", name: "Fridge", low: 1.5, high: 1.5 },
    { id: "washer", name: "Washer", low: 1, high: 1 },
    { id: "dryer", name: "Dryer", low: 1, high: 1 },
    { id: "dresser", name: "Dresser", low: 1, high: 1.5 },
    { id: "tv", name: "TV", low: 0.25, high: 0.25 },
    { id: "trash_bag", name: "Trash bag (full, contractor size)", low: 0.25, high: 0.25 },
  ],

  constructionExamples: "drywall, wood, loose concrete, dirt, rocks, and similar",
  cubicYardHelp:
    "1 cubic yard is a 3 ft × 3 ft × 3 ft pile — about the size of a washing machine, or 4 full contractor trash bags.",

  hazardous: ["Paint", "Chemicals", "Fuels (gas, oil, propane)", "Asbestos"],
  demolition: ["Hot tubs", "Sheds", "Breaking up concrete slabs or other structures"],

  cities: [
    "West Palm Beach",
    "Boca Raton",
    "Boynton Beach",
    "Delray Beach",
    "Lake Worth Beach",
    "Palm Beach Gardens",
    "Wellington",
    "Jupiter",
    "Greenacres",
    "Royal Palm Beach",
    "Lantana",
    "Riviera Beach",
    "Palm Springs",
    "North Palm Beach",
    "Loxahatchee",
    "Westlake",
    "Highland Beach",
  ],

  // Photo upload
  photos: {
    max: 4,
    longSide: 1024,
    jpegQuality: 0.72,
    maxVideos: 1, // a video counts as one of the 4 uploads
    videoFrames: 6, // still frames taken from a video and sent to the AI
    videoLongSide: 768,
    timeoutMs: 32000, // the server gives Gemini 25s; Netlify stops at 30s
  },

  // AI calibration. The AI sizes piles (debris, wood, branches, mixed junk)
  // smaller than they really are. Its pile sizes are multiplied by this number.
  // Set from one real job: a wood/fence debris pile Enrique loaded as about
  // 3/4 of a trailer ($800). The AI came in around half that on 4 of 5 tries.
  // Raise it if AI prices keep coming in low; lower it if they come in high;
  // 1 turns it off. Items from the size table above and tires are not changed.
  ai: {
    pileSizeFactor: 1.5,
  },
};
