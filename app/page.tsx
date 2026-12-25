import AnalyzeClient from "./analyze-client";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Infracis | See what a change in the city does to a place",
  description:
    "Simulate road closures, heavy rain and other changes, follow each effect through the infrastructure it depends on, and see the evidence behind every conclusion."
};

export default function HomePage() {
  return <AnalyzeClient />;
}
