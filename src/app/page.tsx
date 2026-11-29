import { ResidentTracker } from "@/components/resident-tracker";
import { demoScenarioSchema } from "@/components/demo-scenarios";
import { usbPreviewEnabled } from "@/server/config";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string; usb?: string; scenario?: string }>;
}) {
  const query = await searchParams;
  const demo = process.env.NODE_ENV === "development" && query.demo === "1";
  const usb = !demo && query.usb === "1" && usbPreviewEnabled();
  return (
    <ResidentTracker
      demo={demo}
      usb={usb}
      initialDemoScenario={demoScenarioSchema.catch("initial").parse(query.scenario)}
    />
  );
}
