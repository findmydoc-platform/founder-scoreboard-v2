import { permanentRedirect } from "next/navigation";

export default function LegacySprintPage() {
  permanentRedirect("/planning");
}
