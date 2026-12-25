import type { ChangeKind } from "./types";

/**
 * Documented events for checking the satellite detector. Criteria were fixed before the first run:
 * an event counts as found when at least 5 ha of an expected kind is centred within 1.5 km;
 * a control passes when under 1% of the clear area is flagged.
 */
export interface HistoricalEvent {
  id: string; name: string; lat: number; lon: number; from: string; to: string;
  expected: ChangeKind[]; role: "development" | "validation" | "control"; what: string; reference: string | null;
}

export const PASS = { minHa: 5, withinM: 1500, controlShare: 0.01 };

export const HISTORICAL_EVENTS: HistoricalEvent[] = [
  { id: "gachibowli", name: "Kancha Gachibowli clearing, Hyderabad", lat: 17.4465, lon: 78.336, from: "2025-03-12", to: "2025-04-30", expected: ["construction", "vegetation_loss"], role: "development",
    what: "Tree clearing halted by India's Supreme Court on 3 April 2025.", reference: "https://api.sci.gov.in/supremecourt/2025/17597/17597_2025_2_810_60673_Order_03-Apr-2025.pdf" },
  { id: "grunheide", name: "Tesla factory site, Grünheide", lat: 52.395, lon: 13.79, from: "2019-08-20", to: "2020-08-20", expected: ["construction", "vegetation_loss"], role: "validation",
    what: "Pine plantation felled in February 2020 before factory construction.", reference: "https://en.wikipedia.org/wiki/Gigafactory_Berlin-Brandenburg" },
  { id: "jewar", name: "Noida International Airport, Jewar", lat: 28.175, lon: 77.61, from: "2021-03-10", to: "2023-03-10", expected: ["construction", "vegetation_loss"], role: "validation",
    what: "Farmland converted after the foundation stone was laid in November 2021.", reference: "https://en.wikipedia.org/wiki/Noida_International_Airport" },
  { id: "kakhovka", name: "Kakhovka Reservoir, Ukraine", lat: 47.5, lon: 34.4, from: "2022-08-15", to: "2023-08-15", expected: ["water_change"], role: "validation",
    what: "Reservoir drained after the dam was breached on 6 June 2023.", reference: "https://en.wikipedia.org/wiki/Destruction_of_the_Kakhovka_Dam" },
  { id: "paris", name: "Central Paris", lat: 48.866, lon: 2.336, from: "2021-07-15", to: "2022-07-15", expected: [], role: "control",
    what: "Dense historic centre with little expected change.", reference: null },
  { id: "barcelona", name: "Eixample, Barcelona", lat: 41.392, lon: 2.163, from: "2021-07-15", to: "2022-07-15", expected: [], role: "control",
    what: "Dense city grid with little expected change.", reference: null }
];
