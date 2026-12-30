import { redirect } from "next/navigation";

export default function AddShowPage() {
  redirect("/shows?view=discover&focus=1");
}
