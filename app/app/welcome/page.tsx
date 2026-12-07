import { redirect } from "next/navigation";
import { getAppContext, needsWelcome } from "@/lib/app/context";
import NoLab from "../components/NoLab";
import WelcomeFlow from "./WelcomeFlow";

export const metadata = { title: "Welcome — OpenDesk" };

// First-time welcome: shown once per person (from /app), can be skipped.
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ again?: string }> }) {
  const { again } = await searchParams;
  const { lab, fullName } = await getAppContext();
  if (!lab) return <NoLab />;
  if (!again && !(await needsWelcome())) redirect("/app");
  return <WelcomeFlow labName={lab.name} firstName={(fullName ?? "").split(" ")[0] || null} paused={lab.status === "paused"} />;
}
